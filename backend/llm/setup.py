"""Guided Ollama setup status (#133)."""

from __future__ import annotations

from capabilities.ollama import detect_ollama, find_ollama_binary
from embeddings.client import model_available
from embeddings.store import DEFAULT_EMBED_MODEL
from llm.client import DEFAULT_CHAT_MODEL, chat_model_available
from llm.pull import REQUIRED_MODELS, get_pull_job, missing_required_models
from llm.schemas import ModelPullStatus, OllamaSetupStatus


async def ollama_setup_status() -> OllamaSetupStatus:
    """Engine + default-model readiness for the Settings guided UI."""
    ollama = await detect_ollama()
    binary = find_ollama_binary()
    embedding_ready = bool(ollama.available) and model_available(DEFAULT_EMBED_MODEL)
    chat_ready = bool(ollama.available) and chat_model_available(DEFAULT_CHAT_MODEL)
    missing = missing_required_models() if ollama.available else list(REQUIRED_MODELS)
    pull = get_pull_job().snapshot()
    return OllamaSetupStatus(
        ollama_status=ollama.status,
        binary_path=str(binary) if binary is not None else None,
        embedding_ready=embedding_ready,
        chat_ready=chat_ready,
        missing_models=missing,
        required_models=list(REQUIRED_MODELS),
        pull=ModelPullStatus(**pull),
    )
