"""API models for local chat (#70 / #99)."""

from typing import Literal

from pydantic import BaseModel, Field


class ChatRequest(BaseModel):
    prompt: str = Field(..., min_length=1)
    system: str | None = None


class ChatResponse(BaseModel):
    reply: str
    model: str


class ModelPullStatus(BaseModel):
    """Progress for in-app ``ollama pull`` (#133)."""

    state: str = "idle"
    current_model: str | None = None
    completed_models: list[str] = Field(default_factory=list)
    pending_models: list[str] = Field(default_factory=list)
    completed_bytes: int = 0
    total_bytes: int = 0
    message: str = ""
    error: str | None = None


class OllamaSetupStatus(BaseModel):
    """Guided setup snapshot (#133) — engine + default models + pull job."""

    ollama_status: str
    binary_path: str | None = None
    embedding_ready: bool = False
    chat_ready: bool = False
    missing_models: list[str] = Field(default_factory=list)
    required_models: list[str] = Field(default_factory=list)
    pull: ModelPullStatus = Field(default_factory=ModelPullStatus)


FitTier = Literal["ok", "tight", "not_recommended", "unknown"]


class ChatModelOption(BaseModel):
    name: str
    params_b: float | None = None
    tier: FitTier = "unknown"
    note: str = ""
    recommended: bool = False
    available: bool = False


class ChatModelStatus(BaseModel):
    """Installed chat model pick + soft hardware fit (#99)."""

    selected: str
    default: str
    embed_locked: str = "nomic-embed-text"
    tier: FitTier = "unknown"
    note: str = ""
    advisory: bool = True
    ready: bool = False
    options: list[ChatModelOption] = Field(default_factory=list)


class ChatModelSelectRequest(BaseModel):
    model: str = Field(..., min_length=1)


class SessionHistoryTurn(BaseModel):
    """One prior Q&A turn for session follow-ups (#73)."""

    question: str = Field(..., min_length=1)
    answer: str = Field(..., min_length=1)


class SearchBody(BaseModel):
    """POST /search — same as GET plus optional session history (#73)."""

    q: str = ""
    limit: int = Field(default=50, ge=1, le=200)
    mode: str = "auto"
    history: list[SessionHistoryTurn] = Field(default_factory=list)
