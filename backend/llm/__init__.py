"""Local LLM (Ollama chat) + RAG — #70 / #71 / #72."""

from llm.client import (
    DEFAULT_CHAT_MODEL,
    ChatClientError,
    chat,
    chat_model_available,
)
from llm.rag import run_rag

__all__ = [
    "DEFAULT_CHAT_MODEL",
    "ChatClientError",
    "chat",
    "chat_model_available",
    "run_rag",
]
