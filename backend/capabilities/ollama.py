import os
import shutil
from pathlib import Path

import httpx

from capabilities.schema import OllamaCapability

OLLAMA_BASE_URL = "http://127.0.0.1:11434"
PROBE_TIMEOUT_SECONDS = 2.0


def ollama_binary_candidates() -> list[Path]:
    """Likely Windows (and PATH) locations for the Ollama executable."""
    out: list[Path] = []
    which = shutil.which("ollama")
    if which:
        out.append(Path(which))

    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        local = Path(local_app_data) / "Programs" / "Ollama"
        out.extend(
            [
                local / "ollama.exe",
                local / "ollama app.exe",
                local / "ollama.app.exe",
            ]
        )

    program_files = os.environ.get("ProgramFiles")
    if program_files:
        out.append(Path(program_files) / "Ollama" / "ollama.exe")

    seen: set[str] = set()
    unique: list[Path] = []
    for path in out:
        key = str(path).casefold()
        if key in seen:
            continue
        seen.add(key)
        unique.append(path)
    return unique


def find_ollama_binary() -> Path | None:
    """First existing Ollama binary, or None if not installed."""
    for path in ollama_binary_candidates():
        if path.is_file():
            return path
    return None


def _ollama_binary_present() -> bool:
    return find_ollama_binary() is not None


async def detect_ollama(base_url: str = OLLAMA_BASE_URL) -> OllamaCapability:
    """Probe Ollama without raising — missing/stopped is a capability signal."""
    try:
        async with httpx.AsyncClient(timeout=PROBE_TIMEOUT_SECONDS) as client:
            response = await client.get(f"{base_url.rstrip('/')}/api/version")
            response.raise_for_status()
            payload = response.json()
            version = payload.get("version") if isinstance(payload, dict) else None
            return OllamaCapability(
                available=True,
                status="available",
                version=str(version) if version is not None else None,
                base_url=base_url,
            )
    except Exception:
        if _ollama_binary_present():
            return OllamaCapability(
                available=False,
                status="unavailable",
                version=None,
                base_url=base_url,
            )
        return OllamaCapability(
            available=False,
            status="not_installed",
            version=None,
            base_url=base_url,
        )
