"""Guided Ollama setup — model pull + binary probe (#133)."""

import json
from unittest.mock import MagicMock, patch

import httpx
import pytest

from capabilities.ollama import find_ollama_binary, ollama_binary_candidates
from llm.pull import (
    REQUIRED_MODELS,
    ModelPullError,
    ModelPullJob,
    missing_required_models,
    parse_pull_line,
    pull_one_model,
)


def test_parse_pull_line():
    assert parse_pull_line("") is None
    assert parse_pull_line("not-json") is None
    payload = parse_pull_line(
        json.dumps({"status": "downloading", "completed": 10, "total": 100})
    )
    assert payload is not None
    assert payload["completed"] == 10
    assert payload["total"] == 100


def test_pull_one_model_streams_until_success():
    lines = [
        '{"status":"pulling manifest"}',
        '{"status":"downloading","completed":50,"total":100}',
        '{"status":"success"}',
    ]
    stream = MagicMock()
    stream.__enter__.return_value = stream
    stream.__exit__.return_value = None
    stream.raise_for_status = MagicMock()
    stream.iter_lines.return_value = lines

    client = MagicMock()
    client.__enter__.return_value = client
    client.__exit__.return_value = None
    client.stream.return_value = stream

    progress: list[dict] = []
    with patch("llm.pull.httpx.Client", return_value=client):
        with patch("llm.pull.clear_model_cache"):
            with patch("llm.pull.model_available", return_value=True):
                pull_one_model("nomic-embed-text", on_progress=progress.append)

    assert any(p.get("status") == "success" for p in progress)
    args, kwargs = client.stream.call_args
    assert args[0] == "POST"
    assert args[1].endswith("/api/pull")
    assert kwargs["json"] == {"model": "nomic-embed-text", "stream": True}


def test_pull_one_model_raises_on_error_line():
    stream = MagicMock()
    stream.__enter__.return_value = stream
    stream.__exit__.return_value = None
    stream.raise_for_status = MagicMock()
    stream.iter_lines.return_value = ['{"error":"disk full"}']

    client = MagicMock()
    client.__enter__.return_value = client
    client.__exit__.return_value = None
    client.stream.return_value = stream

    with patch("llm.pull.httpx.Client", return_value=client):
        with pytest.raises(ModelPullError, match="disk full"):
            pull_one_model("llama3.2:3b")


def test_pull_one_model_connection_error():
    with patch(
        "llm.pull.httpx.Client",
        side_effect=httpx.ConnectError("refused"),
    ):
        with pytest.raises(ModelPullError, match="failed"):
            pull_one_model("nomic-embed-text")


def test_missing_required_models_uses_tags():
    with patch(
        "llm.pull.model_available",
        side_effect=lambda name, **_k: name == "nomic-embed-text",
    ):
        assert missing_required_models() == ["llama3.2:3b"]


def test_pull_job_skips_when_nothing_missing():
    job = ModelPullJob(pull_fn=lambda *_a: (_ for _ in ()).throw(AssertionError("no pull")))
    with patch("llm.pull.missing_required_models", return_value=[]):
        with patch("llm.pull.backfill_pending_embeddings") as backfill:
            snap = job.start()
    assert snap["state"] == "success"
    assert snap["error"] is None
    assert list(REQUIRED_MODELS) == list(job.snapshot()["completed_models"])
    backfill.assert_called_once()


def test_pull_job_runs_models_and_records_progress():
    def fake_pull(model: str, on_progress) -> None:
        on_progress({"status": "downloading", "completed": 3, "total": 9})
        on_progress({"status": "success"})

    job = ModelPullJob(pull_fn=fake_pull)
    with patch("llm.pull.backfill_pending_embeddings") as backfill:
        snap = job.start(["nomic-embed-text", "llama3.2:3b"])
        assert snap["state"] == "running"
        if job._thread is not None:
            job._thread.join(timeout=2.0)
        done = job.snapshot()
        assert done["state"] == "success"
        assert done["completed_models"] == ["nomic-embed-text", "llama3.2:3b"]
        assert done["pending_models"] == []
        assert done["error"] is None
        assert backfill.call_count >= 1


def test_pull_job_backfills_when_models_already_present():
    job = ModelPullJob(pull_fn=lambda *_a: (_ for _ in ()).throw(AssertionError("no pull")))
    with patch("llm.pull.missing_required_models", return_value=[]):
        with patch("llm.pull.backfill_pending_embeddings") as backfill:
            snap = job.start()
    assert snap["state"] == "success"
    backfill.assert_called_once()


def test_pull_job_second_start_does_not_restart():
    started = {"n": 0}
    gate = __import__("threading").Event()

    def blocking_pull(_model: str, _on_progress) -> None:
        started["n"] += 1
        gate.wait(timeout=2.0)

    job = ModelPullJob(pull_fn=blocking_pull)
    first = job.start(["nomic-embed-text"])
    second = job.start(["llama3.2:3b"])
    assert first["state"] == "running"
    assert second["state"] == "running"
    assert second["current_model"] == "nomic-embed-text"
    gate.set()
    if job._thread is not None:
        job._thread.join(timeout=2.0)
    assert started["n"] == 1


def test_find_ollama_binary_none(monkeypatch, tmp_path):
    monkeypatch.delenv("LOCALAPPDATA", raising=False)
    monkeypatch.delenv("ProgramFiles", raising=False)
    monkeypatch.setattr("capabilities.ollama.shutil.which", lambda _n: None)
    assert find_ollama_binary() is None
    assert ollama_binary_candidates() == []


def test_find_ollama_binary_localappdata(monkeypatch, tmp_path):
    exe = tmp_path / "Programs" / "Ollama" / "ollama.exe"
    exe.parent.mkdir(parents=True)
    exe.write_bytes(b"mz")
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    monkeypatch.delenv("ProgramFiles", raising=False)
    monkeypatch.setattr("capabilities.ollama.shutil.which", lambda _n: None)
    found = find_ollama_binary()
    assert found == exe


@pytest.fixture()
def temp_db(tmp_path, monkeypatch):
    from db import init_db

    db_path = tmp_path / "test-index.db"
    monkeypatch.setenv("AIDESKTOP_DB", str(db_path))
    init_db(db_path)
    return db_path


def test_get_ollama_setup_endpoint(temp_db):
    from fastapi.testclient import TestClient
    from llm.schemas import ModelPullStatus, OllamaSetupStatus
    from main import app

    async def fake_status():
        return OllamaSetupStatus(
            ollama_status="not_installed",
            binary_path=None,
            embedding_ready=False,
            chat_ready=False,
            missing_models=["nomic-embed-text", "llama3.2:3b"],
            required_models=["nomic-embed-text", "llama3.2:3b"],
            pull=ModelPullStatus(state="idle"),
        )

    with patch("main.ollama_setup_status", fake_status):
        client = TestClient(app)
        response = client.get("/ollama/setup")
    assert response.status_code == 200
    body = response.json()
    assert body["ollama_status"] == "not_installed"
    assert "nomic-embed-text" in body["required_models"]
    assert body["pull"]["state"] == "idle"


def test_post_ollama_pull_503_when_engine_down(temp_db):
    from fastapi.testclient import TestClient
    from llm.schemas import ModelPullStatus, OllamaSetupStatus
    from main import app

    async def fake_status():
        return OllamaSetupStatus(
            ollama_status="unavailable",
            binary_path="C:\\fake\\ollama.exe",
            missing_models=["nomic-embed-text"],
            required_models=["nomic-embed-text", "llama3.2:3b"],
            pull=ModelPullStatus(state="idle"),
        )

    with patch("main.ollama_setup_status", fake_status):
        client = TestClient(app)
        response = client.post("/ollama/models/pull")
    assert response.status_code == 503
    assert "not running" in response.json()["detail"].lower()
