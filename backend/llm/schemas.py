"""API models for local chat (#70)."""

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
