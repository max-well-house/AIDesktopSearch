"""In-app Ollama model pull with progress (#133)."""

from __future__ import annotations

import json
import logging
import threading
from typing import Any, Callable

import httpx

from embeddings.client import OLLAMA_BASE_URL, clear_model_cache, model_available
from embeddings.store import DEFAULT_EMBED_MODEL
from llm.client import DEFAULT_CHAT_MODEL

logger = logging.getLogger(__name__)

REQUIRED_MODELS = (DEFAULT_EMBED_MODEL, DEFAULT_CHAT_MODEL)
PULL_CONNECT_TIMEOUT_SECONDS = 10.0


class ModelPullError(RuntimeError):
    """Ollama /api/pull failed."""


def missing_required_models(
    *,
    base_url: str = OLLAMA_BASE_URL,
) -> list[str]:
    """Default models not yet present in ``/api/tags``."""
    missing: list[str] = []
    for name in REQUIRED_MODELS:
        if not model_available(name, base_url=base_url):
            missing.append(name)
    return missing


def parse_pull_line(line: str) -> dict[str, Any] | None:
    """Parse one NDJSON object from Ollama ``/api/pull``."""
    text = (line or "").strip()
    if not text:
        return None
    try:
        payload = json.loads(text)
    except json.JSONDecodeError:
        return None
    return payload if isinstance(payload, dict) else None


def pull_one_model(
    model: str,
    *,
    base_url: str = OLLAMA_BASE_URL,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
) -> None:
    """
    Stream ``POST /api/pull`` until success.

    ``on_progress`` receives parsed status objects (completed/total/status).
    """
    name = (model or "").strip()
    if not name:
        raise ModelPullError("model name required")

    url = f"{base_url.rstrip('/')}/api/pull"
    timeout = httpx.Timeout(
        connect=PULL_CONNECT_TIMEOUT_SECONDS,
        read=None,
        write=30.0,
        pool=10.0,
    )
    try:
        with httpx.Client(timeout=timeout) as client:
            with client.stream(
                "POST",
                url,
                json={"model": name, "stream": True},
            ) as response:
                response.raise_for_status()
                saw_success = False
                for line in response.iter_lines():
                    payload = parse_pull_line(line)
                    if payload is None:
                        continue
                    err = payload.get("error")
                    if err:
                        raise ModelPullError(str(err))
                    if on_progress is not None:
                        on_progress(payload)
                    status = str(payload.get("status") or "").strip().lower()
                    if status == "success":
                        saw_success = True
                if not saw_success:
                    raise ModelPullError(f"pull of {name!r} ended without success")
    except ModelPullError:
        raise
    except httpx.HTTPError as exc:
        raise ModelPullError(f"Ollama pull request failed: {exc}") from exc

    clear_model_cache()
    if not model_available(name, base_url=base_url):
        # Tags can lag a moment; treat stream success as enough.
        logger.info("pull finished for %s but tags cache still empty", name)


def backfill_pending_embeddings() -> int:
    """
    Enqueue files that have FTS text but no chunks.

    After a first-time embed-model pull, indexed folders can become
    ``semantic_query_ready`` without a rescan or a shell.
    """
    try:
        from embeddings.generate import list_pending_embed_file_ids
        from embeddings.queue import get_embed_queue

        pending = list_pending_embed_file_ids()
        if not pending:
            return 0
        return get_embed_queue().enqueue_many(pending)
    except Exception:  # noqa: BLE001
        logger.debug("embed backfill after model pull skipped", exc_info=True)
        return 0


class ModelPullJob:
    """
    Background pull of missing required models (one at a time).

    A second start while running returns the current snapshot — no second worker.
    """

    def __init__(
        self,
        *,
        pull_fn: Callable[[str, Callable[[dict[str, Any]], None]], None] | None = None,
    ) -> None:
        self._pull_fn = pull_fn
        self._lock = threading.RLock()
        self._thread: threading.Thread | None = None
        self._state = "idle"
        self._current_model: str | None = None
        self._completed_models: list[str] = []
        self._pending_models: list[str] = []
        self._completed_bytes = 0
        self._total_bytes = 0
        self._message = ""
        self._error: str | None = None

    def _resolver(self) -> Callable[[str, Callable[[dict[str, Any]], None]], None]:
        if self._pull_fn is not None:
            return self._pull_fn

        def _default(model: str, on_progress: Callable[[dict[str, Any]], None]) -> None:
            pull_one_model(model, on_progress=on_progress)

        return _default

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return {
                "state": self._state,
                "current_model": self._current_model,
                "completed_models": list(self._completed_models),
                "pending_models": list(self._pending_models),
                "completed_bytes": self._completed_bytes,
                "total_bytes": self._total_bytes,
                "message": self._message,
                "error": self._error,
            }

    def start(self, models: list[str] | None = None) -> dict[str, Any]:
        """Begin pulling ``models`` (defaults to currently missing required)."""
        wanted = [m.strip() for m in (models or missing_required_models()) if m and m.strip()]
        do_backfill = False
        with self._lock:
            if self._state == "running":
                return self.snapshot()
            if not wanted:
                self._state = "success"
                self._current_model = None
                self._completed_models = list(REQUIRED_MODELS)
                self._pending_models = []
                self._completed_bytes = 0
                self._total_bytes = 0
                self._message = "Required models are already installed."
                self._error = None
                do_backfill = True
            else:
                self._state = "running"
                self._current_model = wanted[0]
                self._completed_models = []
                self._pending_models = list(wanted)
                self._completed_bytes = 0
                self._total_bytes = 0
                self._message = f"Downloading {wanted[0]}…"
                self._error = None
                self._thread = threading.Thread(
                    target=self._worker,
                    args=(list(wanted),),
                    name="ollama-model-pull",
                    daemon=True,
                )
                self._thread.start()
            snap = self.snapshot()
        if do_backfill:
            backfill_pending_embeddings()
        return snap

    def _on_progress(self, payload: dict[str, Any]) -> None:
        status = str(payload.get("status") or "downloading").strip()
        completed = payload.get("completed")
        total = payload.get("total")
        with self._lock:
            model = self._current_model or "model"
            self._message = f"{status} {model}".strip()
            if isinstance(completed, (int, float)):
                self._completed_bytes = int(completed)
            if isinstance(total, (int, float)):
                self._total_bytes = int(total)

    def _worker(self, models: list[str]) -> None:
        pull = self._resolver()
        try:
            for name in models:
                with self._lock:
                    self._current_model = name
                    self._pending_models = [
                        m for m in self._pending_models if m != name
                    ]
                    self._completed_bytes = 0
                    self._total_bytes = 0
                    self._message = f"Downloading {name}…"
                pull(name, self._on_progress)
                with self._lock:
                    if name not in self._completed_models:
                        self._completed_models.append(name)
                if name == DEFAULT_EMBED_MODEL:
                    backfill_pending_embeddings()
            with self._lock:
                self._state = "success"
                self._current_model = None
                self._pending_models = []
                self._message = "Models ready."
                self._error = None
        except Exception as exc:  # noqa: BLE001
            logger.info("model pull failed: %s", exc)
            with self._lock:
                self._state = "error"
                self._error = str(exc)
                self._message = str(exc)


_JOB: ModelPullJob | None = None
_JOB_LOCK = threading.Lock()


def get_pull_job() -> ModelPullJob:
    global _JOB
    with _JOB_LOCK:
        if _JOB is None:
            _JOB = ModelPullJob()
        return _JOB
