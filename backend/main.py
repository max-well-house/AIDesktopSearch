import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import JSONResponse

from capabilities import build_capabilities
from capabilities.schema import HealthResponse
from db import init_db
from indexer import delete_root, index_status, scan_and_save, set_root_auto_watch, wipe_index_database
from indexer.schemas import (
    CitationHit,
    DeleteRootResponse,
    EmbeddingBackfillResponse,
    EmbeddingControlResponse,
    EmbeddingSmokeResponse,
    IndexStatusResponse,
    RootAutoWatchRequest,
    RootStatus,
    ScanRequest,
    ScanResponse,
    SearchHit,
    SearchResponse,
    WatchControlResponse,
    WipeIndexResponse,
)
from indexer.search import DEFAULT_LIMIT, MAX_LIMIT
from indexer.watch import get_watch_manager
from search import execute_search
from embeddings.store import run_store_smoke
from embeddings.queue import get_embed_queue
from embeddings.generate import list_pending_embed_file_ids
from embeddings.store import DEFAULT_EMBED_MODEL
from llm.chat_model import (
    chat_model_status,
    is_likely_chat_model,
    resolve_chat_model,
    set_chat_model,
)
from llm.client import ChatClientError, chat, chat_model_available
from llm.pull import get_pull_job
from llm.schemas import (
    ChatModelSelectRequest,
    ChatModelStatus,
    ChatRequest,
    ChatResponse,
    ModelPullStatus,
    OllamaSetupStatus,
    SearchBody,
)
from llm.setup import ollama_setup_status
from capabilities.gpu import detect_gpu

APP_VERSION = "0.0.4"


def _reconcile_and_watch_all() -> None:
    """Startup: rescan each root (catch offline changes), then start watchers."""
    status = index_status()
    manager = get_watch_manager()
    manager.start()
    for root in status.get("roots") or []:
        path = root.get("path")
        root_id = root.get("id")
        if not path or root_id is None:
            continue
        try:
            scan_and_save(path)
        except (FileNotFoundError, NotADirectoryError, OSError):
            # Root missing (e.g. unplugged drive) — skip watch until rescan.
            continue
        if root.get("auto_watch", True):
            manager.watch_root(int(root_id), path)
        else:
            manager.unwatch_root(int(root_id))


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Create data/index.db + schema foundation on every process start (#39).
    init_db()
    get_embed_queue().start()
    _reconcile_and_watch_all()
    try:
        yield
    finally:
        get_watch_manager().stop()
        get_embed_queue().stop()


app = FastAPI(title="AI Desktop Search API", version=APP_VERSION, lifespan=lifespan)


def _utc_timestamp() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _status_with_watch() -> dict:
    payload = index_status()
    watch = get_watch_manager().status()
    embed = get_embed_queue().status()
    payload["watching"] = watch["watching"]
    payload["watched_roots"] = watch["watched_roots"]
    payload["queue_depth"] = watch["queue_depth"]
    payload["watch_paused"] = watch["paused"]
    payload["embed_queue_depth"] = embed["queue_depth"]
    payload["embed_paused"] = embed["paused"]
    payload["embed_completed"] = embed["completed"]
    payload["embed_failed"] = embed["failed"]
    payload["embed_last_error"] = embed["last_error"]
    try:
        payload["embed_pending_files"] = len(list_pending_embed_file_ids())
    except Exception:
        payload["embed_pending_files"] = 0
    return payload


async def _health_payload() -> HealthResponse:
    return HealthResponse(
        status="healthy",
        version=APP_VERSION,
        timestamp=_utc_timestamp(),
        capabilities=await build_capabilities(),
    )


@app.get("/health", response_model=HealthResponse)
async def health():
    payload = await _health_payload()
    return JSONResponse(
        content=payload.model_dump(),
        headers={"Cache-Control": "no-store"},
    )


@app.get("/")
async def root():
    """Compatibility shim — same healthy capability payload as /health."""
    payload = await _health_payload()
    return JSONResponse(
        content=payload.model_dump(),
        headers={"Cache-Control": "no-store"},
    )


@app.get("/index/status", response_model=IndexStatusResponse)
async def get_index_status():
    """How many files/roots are in SQLite — for Footer + System Status (#41)."""
    return IndexStatusResponse(**_status_with_watch())


@app.post("/index/scan", response_model=ScanResponse)
async def post_index_scan(body: ScanRequest):
    """
    Walk a user-selected folder and persist file metadata (#40 / #41).

    Only the given path is scanned — never a silent whole-disk crawl.
    Starts live watching for the root after a successful scan (#48–#52).
    PDF extract runs in a worker thread so the event loop stays responsive (#58).
    """
    try:
        result = await asyncio.to_thread(scan_and_save, body.path)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except NotADirectoryError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    status = index_status()
    root_meta = next(
        (r for r in (status.get("roots") or []) if r.get("id") == result["root_id"]),
        None,
    )
    if root_meta is None or root_meta.get("auto_watch", True):
        get_watch_manager().watch_root(result["root_id"], result["root_path"])
    else:
        get_watch_manager().unwatch_root(result["root_id"])
    return ScanResponse(**result)


@app.patch("/index/roots/{root_id}/auto-watch", response_model=RootStatus)
async def patch_root_auto_watch(root_id: int, body: RootAutoWatchRequest):
    """Per-root live watch on/off (#118). Off = Rescan-only for that folder."""
    result = set_root_auto_watch(root_id, body.auto_watch)
    if result is None:
        raise HTTPException(status_code=404, detail=f"Root {root_id} not found")
    manager = get_watch_manager()
    if body.auto_watch:
        manager.watch_root(result["id"], result["path"])
    else:
        manager.unwatch_root(result["id"])
    return RootStatus(**result)


@app.post("/index/wipe", response_model=WipeIndexResponse)
async def post_index_wipe():
    """
    Delete and recreate the index database (#114).

    Stops watchers first. Does not delete original files on disk.
    """
    manager = get_watch_manager()
    manager.stop()
    try:
        result = await asyncio.to_thread(wipe_index_database)
    finally:
        # Empty corpus — restart manager so future scans can attach watchers.
        manager.start()
    return WipeIndexResponse(**result)


@app.delete("/index/roots/{root_id}", response_model=DeleteRootResponse)
async def delete_index_root(root_id: int):
    """Remove an indexed folder root and its file rows (#40)."""
    get_watch_manager().unwatch_root(root_id)
    result = delete_root(root_id)
    if result is None:
        raise HTTPException(status_code=404, detail=f"Root {root_id} not found")
    return DeleteRootResponse(**result)


@app.post("/index/watch/pause", response_model=WatchControlResponse)
async def pause_watch():
    """Pause live index updates without freezing the API (#52 / Decision #003)."""
    manager = get_watch_manager()
    manager.pause()
    return WatchControlResponse(**manager.status())


@app.post("/index/watch/resume", response_model=WatchControlResponse)
async def resume_watch():
    """Resume draining the watcher queue after pause."""
    manager = get_watch_manager()
    manager.resume()
    return WatchControlResponse(**manager.status())


@app.post("/index/embeddings/smoke", response_model=EmbeddingSmokeResponse)
async def post_embeddings_smoke():
    """
    Round-trip a throwaway vector to verify sqlite-vec (#67).

    Requires at least one indexed file. Does not leave smoke rows behind.
    """
    result = await asyncio.to_thread(run_store_smoke)
    return EmbeddingSmokeResponse(**result)


@app.get("/index/embeddings/status", response_model=EmbeddingControlResponse)
async def get_embeddings_status():
    """Embed queue + pending file count (#66)."""
    q = get_embed_queue().status()
    pending = await asyncio.to_thread(list_pending_embed_file_ids)
    return EmbeddingControlResponse(
        **q,
        pending_files=len(pending),
        model_id=DEFAULT_EMBED_MODEL,
    )


@app.post("/index/embeddings/pause", response_model=EmbeddingControlResponse)
async def pause_embeddings():
    """Pause background embedding generation (Decision #003)."""
    manager = get_embed_queue()
    manager.pause()
    q = manager.status()
    pending = await asyncio.to_thread(list_pending_embed_file_ids)
    return EmbeddingControlResponse(
        **q,
        pending_files=len(pending),
        model_id=DEFAULT_EMBED_MODEL,
    )


@app.post("/index/embeddings/resume", response_model=EmbeddingControlResponse)
async def resume_embeddings():
    """Resume draining the embed queue."""
    manager = get_embed_queue()
    manager.resume()
    q = manager.status()
    pending = await asyncio.to_thread(list_pending_embed_file_ids)
    return EmbeddingControlResponse(
        **q,
        pending_files=len(pending),
        model_id=DEFAULT_EMBED_MODEL,
    )


@app.post("/index/embeddings/backfill", response_model=EmbeddingBackfillResponse)
async def backfill_embeddings():
    """
    Recovery enqueue for files with FTS text but no chunks (#66 / #124).

    Content sync auto-enqueues; this remains for tests and catching-up orphans.
    """
    pending = await asyncio.to_thread(list_pending_embed_file_ids)
    manager = get_embed_queue()
    enqueued = manager.enqueue_many(pending)
    return EmbeddingBackfillResponse(
        enqueued=enqueued,
        pending_files=len(pending),
        queue_depth=manager.status()["queue_depth"],
        model_id=DEFAULT_EMBED_MODEL,
    )


@app.get("/search", response_model=SearchResponse)
async def get_search(
    q: str = Query("", description="Search query"),
    limit: int = Query(DEFAULT_LIMIT, ge=1, le=MAX_LIMIT),
    mode: str = Query(
        "classic",
        description="classic | semantic | auto | hybrid",
    ),
):
    """Routed search — classic / semantic / hybrid / RAG (#68 / #69 / #71 / #72)."""
    allowed = {"classic", "semantic", "auto", "hybrid"}
    resolved = (mode or "classic").strip().lower()
    if resolved not in allowed:
        resolved = "classic"
    # RAG may call Ollama — keep the event loop free.
    payload = await asyncio.to_thread(
        execute_search, q, limit=limit, mode=resolved  # type: ignore[arg-type]
    )
    citations_raw = payload.get("citations") or []
    return SearchResponse(
        query=payload["query"],
        count=payload["count"],
        results=[SearchHit(**hit) for hit in payload["results"]],
        mode=payload["mode"],
        stages_skipped=payload["stages_skipped"],
        answer=payload.get("answer"),
        citations=[CitationHit(**c) for c in citations_raw],
    )


@app.post("/search", response_model=SearchResponse)
async def post_search(body: SearchBody):
    """Same as GET /search with optional session history for RAG follow-ups (#73)."""
    allowed = {"classic", "semantic", "auto", "hybrid"}
    resolved = (body.mode or "auto").strip().lower()
    if resolved not in allowed:
        resolved = "auto"
    history = [t.model_dump() for t in (body.history or [])]
    payload = await asyncio.to_thread(
        execute_search,
        body.q,
        limit=body.limit,
        mode=resolved,  # type: ignore[arg-type]
        history=history or None,
    )
    citations_raw = payload.get("citations") or []
    return SearchResponse(
        query=payload["query"],
        count=payload["count"],
        results=[SearchHit(**hit) for hit in payload["results"]],
        mode=payload["mode"],
        stages_skipped=payload["stages_skipped"],
        answer=payload.get("answer"),
        citations=[CitationHit(**c) for c in citations_raw],
    )


@app.get("/llm/chat-model", response_model=ChatModelStatus)
async def get_chat_model_status():
    """Selected chat model + installed options with soft fit tiers (#99)."""
    gpu = detect_gpu()
    snap = await asyncio.to_thread(chat_model_status, gpu)
    return ChatModelStatus(**snap)


@app.put("/llm/chat-model", response_model=ChatModelStatus)
async def put_chat_model(body: ChatModelSelectRequest):
    """
    Select an installed Ollama chat model (#99).

    Embed remains locked to nomic-embed-text. Soft-fails selection of missing
    tags with 400; classic/semantic search stay usable.
    """
    name = body.model.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Chat model name required")
    if not is_likely_chat_model(name):
        raise HTTPException(
            status_code=400,
            detail="That looks like an embedding model — chat stays separate; embed is locked to nomic-embed-text.",
        )
    if not chat_model_available(name):
        raise HTTPException(
            status_code=400,
            detail=f"Model {name!r} is not installed in Ollama. Pull it first, then select.",
        )
    set_chat_model(name)
    gpu = detect_gpu()
    snap = await asyncio.to_thread(chat_model_status, gpu)
    return ChatModelStatus(**snap)


@app.post("/llm/chat", response_model=ChatResponse)
async def post_llm_chat(body: ChatRequest):
    """
    Send a prompt to the local Ollama chat model (#70).

    Soft-fails with 503 when Ollama or the selected chat model is unavailable;
    classic/semantic search remain usable (Decision #003).
    """
    model = resolve_chat_model()
    try:
        reply = await asyncio.to_thread(
            chat,
            body.prompt,
            system=body.system,
            model=model,
        )
    except ChatClientError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return ChatResponse(reply=reply, model=model)


@app.get("/ollama/setup", response_model=OllamaSetupStatus)
async def get_ollama_setup():
    """Guided setup snapshot — engine, default models, pull progress (#133)."""
    return await ollama_setup_status()


@app.post("/ollama/models/pull", response_model=ModelPullStatus)
async def post_ollama_models_pull():
    """
    Start pulling missing default models (nomic-embed-text, llama3.2:3b).

    No-op success if they are already present. Soft-fails 503 when Ollama
    is not answering — classic search stays usable (Decision #003).
    """
    setup = await ollama_setup_status()
    if setup.ollama_status != "available":
        raise HTTPException(
            status_code=503,
            detail="Ollama is not running. Start it, then download models.",
        )
    job = get_pull_job()
    snapshot = await asyncio.to_thread(job.start)
    return ModelPullStatus(**snapshot)


@app.get("/ollama/models/pull", response_model=ModelPullStatus)
async def get_ollama_models_pull():
    """Current in-app model pull progress (#133)."""
    return ModelPullStatus(**get_pull_job().snapshot())
