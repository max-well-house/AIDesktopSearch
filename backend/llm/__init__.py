"""Local LLM (Ollama chat) + RAG — #70 / #71 / #72."""

from llm.client import (
    DEFAULT_CHAT_MODEL,
    ChatClientError,
    chat,
    chat_model_available,
)
from llm.pull import REQUIRED_MODELS, get_pull_job
from llm.rag import run_rag

__all__ = [
    "DEFAULT_CHAT_MODEL",
    "REQUIRED_MODELS",
    "ChatClientError",
    "chat",
    "chat_model_available",
    "get_pull_job",
    "run_rag",
]
