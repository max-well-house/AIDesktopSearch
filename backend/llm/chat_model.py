"""Active chat model + soft hardware fit tiers (#99).

Embed stays locked to nomic-embed-text elsewhere. Fit checks are advisory only.
"""

from __future__ import annotations

import os
import re
from typing import Literal

from capabilities.gpu import gpu_preferred
from capabilities.schema import GpuCapability
from embeddings.client import list_ollama_models
from llm.client import DEFAULT_CHAT_MODEL, chat_model_available

FitTier = Literal["ok", "tight", "not_recommended", "unknown"]

# Session override (Settings PUT); env used at process start from Electron prefs.
_selected_chat_model: str | None = None

_PARAM_RE = re.compile(
    r"(?:^|[:\-/._])(\d+(?:\.\d+)?)[bB](?:$|[:\-/._])",
)
_EMBED_HINTS = ("embed", "nomic-embed", "bge-", "e5-", "gte-")


def resolve_chat_model() -> str:
    """Selected chat model: Settings override → env → default."""
    if _selected_chat_model and _selected_chat_model.strip():
        return _selected_chat_model.strip()
    env = (os.environ.get("AIDESKTOP_CHAT_MODEL") or "").strip()
    if env:
        return env
    return DEFAULT_CHAT_MODEL


def set_chat_model(model: str | None) -> str:
    """Set runtime chat model (empty / None resets to env/default)."""
    global _selected_chat_model
    text = (model or "").strip()
    _selected_chat_model = text or None
    return resolve_chat_model()


def is_likely_chat_model(name: str) -> bool:
    """Exclude embedding tags from the chat picker."""
    n = (name or "").strip().lower()
    if not n:
        return False
    return not any(h in n for h in _EMBED_HINTS)


def estimate_params_b(model: str) -> float | None:
    """Best-effort parameter count in billions from a tag like ``llama3.2:3b``."""
    text = (model or "").strip()
    if not text:
        return None
    matches = _PARAM_RE.findall(text)
    if not matches:
        # Trailing size: ``mistral-7b`` / ``Qwen2.5-14B-Instruct``
        tail = re.search(r"(\d+(?:\.\d+)?)[bB](?:-|$)", text)
        if not tail:
            return None
        matches = [tail.group(1)]
    try:
        return float(matches[-1])
    except ValueError:
        return None


def fit_tier_for_model(
    model: str,
    gpu: GpuCapability | None = None,
) -> FitTier:
    """
    Soft fit vs detected GPU (advisory — not a hard guarantee).

    Uses parameter-size heuristics + gpu.available / optional vram_mib.
    """
    params = estimate_params_b(model)
    if params is None:
        return "unknown"

    preferred = gpu_preferred(gpu) if gpu is not None else False
    vram = None
    if gpu is not None and gpu.vram_mib is not None:
        try:
            vram = int(gpu.vram_mib)
        except (TypeError, ValueError):
            vram = None

    if params <= 3.5:
        return "ok"
    if params <= 8.5:
        if preferred and (vram is None or vram >= 6000):
            return "ok"
        if preferred:
            return "tight"
        return "tight"
    if params <= 14.5:
        if preferred and (vram is None or vram >= 10000):
            return "tight"
        return "not_recommended"
    return "not_recommended"


def fit_note(tier: FitTier, *, is_default: bool) -> str:
    """One-line plain-language copy for Settings."""
    if is_default:
        return "Recommended default — sized for Meshen’s primary profile."
    if tier == "ok":
        return "Likely fine on this machine (advisory)."
    if tier == "tight":
        return "May run slowly or use a lot of memory — OK to try."
    if tier == "not_recommended":
        return "Likely too heavy for comfortable use here — not recommended."
    return "Size unknown — fit is a guess; try carefully."


def list_installed_chat_models(
    gpu: GpuCapability | None = None,
) -> list[dict]:
    """Installed Ollama tags that look like chat models, with soft fit."""
    active = resolve_chat_model()
    names = [n for n in list_ollama_models() if is_likely_chat_model(n)]
    # Always surface the active / default even if tags momentarily empty.
    for extra in (active, DEFAULT_CHAT_MODEL):
        if extra and extra not in names and is_likely_chat_model(extra):
            names.append(extra)
    names = sorted(set(names), key=str.lower)

    out: list[dict] = []
    for name in names:
        tier = fit_tier_for_model(name, gpu)
        is_default = name == DEFAULT_CHAT_MODEL or name.startswith(
            DEFAULT_CHAT_MODEL + ":"
        )
        # Prefer exact default tag for the recommended flag.
        recommended = name == DEFAULT_CHAT_MODEL
        out.append(
            {
                "name": name,
                "params_b": estimate_params_b(name),
                "tier": tier,
                "note": fit_note(tier, is_default=recommended),
                "recommended": recommended,
                "available": chat_model_available(name),
            }
        )
    return out


def chat_model_status(gpu: GpuCapability | None = None) -> dict:
    """Snapshot for GET /llm/chat-model."""
    selected = resolve_chat_model()
    options = list_installed_chat_models(gpu)
    selected_opt = next((o for o in options if o["name"] == selected), None)
    tier = (
        selected_opt["tier"]
        if selected_opt
        else fit_tier_for_model(selected, gpu)
    )
    return {
        "selected": selected,
        "default": DEFAULT_CHAT_MODEL,
        "embed_locked": "nomic-embed-text",
        "tier": tier,
        "note": fit_note(
            tier, is_default=selected == DEFAULT_CHAT_MODEL
        ),
        "advisory": True,
        "options": options,
        "ready": chat_model_available(selected),
    }
