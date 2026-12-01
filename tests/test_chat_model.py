"""Chat model pick + soft fit tiers (#99)."""

from capabilities.schema import GpuCapability
from llm.chat_model import (
    estimate_params_b,
    fit_tier_for_model,
    is_likely_chat_model,
    resolve_chat_model,
    set_chat_model,
)
from llm.client import DEFAULT_CHAT_MODEL


def test_estimate_params_from_common_tags():
    assert estimate_params_b("llama3.2:3b") == 3.0
    assert estimate_params_b("mistral:7b") == 7.0
    assert estimate_params_b("qwen2.5:14b") == 14.0
    assert estimate_params_b("llama3.1:70b") == 70.0
    assert estimate_params_b("nomic-embed-text") is None


def test_is_likely_chat_model_filters_embed():
    assert is_likely_chat_model("llama3.2:3b") is True
    assert is_likely_chat_model("nomic-embed-text") is False
    assert is_likely_chat_model("mxbai-embed-large") is False


def test_fit_tiers_prefer_small_default():
    gpu = GpuCapability(available=True, name="Test GPU", vram_mib=8192)
    assert fit_tier_for_model("llama3.2:3b", gpu) == "ok"
    assert fit_tier_for_model("mistral:7b", gpu) == "ok"
    assert fit_tier_for_model("llama3.1:70b", gpu) == "not_recommended"

    cpu = GpuCapability(available=False, name=None, vram_mib=None)
    assert fit_tier_for_model("mistral:7b", cpu) == "tight"


def test_resolve_chat_model_override(monkeypatch):
    set_chat_model(None)
    monkeypatch.delenv("AIDESKTOP_CHAT_MODEL", raising=False)
    assert resolve_chat_model() == DEFAULT_CHAT_MODEL
    set_chat_model("mistral:7b")
    assert resolve_chat_model() == "mistral:7b"
    set_chat_model(None)
    monkeypatch.setenv("AIDESKTOP_CHAT_MODEL", "qwen2.5:3b")
    assert resolve_chat_model() == "qwen2.5:3b"
    set_chat_model(None)
    monkeypatch.delenv("AIDESKTOP_CHAT_MODEL", raising=False)
