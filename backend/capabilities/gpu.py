"""NVIDIA-first GPU capability probe for /health (issue #112).

Detection uses nvidia-smi when present. Other vendors stay available=null
until a later probe; feature gates must use gpu_preferred() only — never
branch on device name strings (Decision #003 rule 9).
"""

from __future__ import annotations

import subprocess
import sys

from capabilities.schema import GpuCapability

PROBE_TIMEOUT_SECONDS = 1.5

_NOTE_PREFERRED = "GPU preferred for Ollama"
_NOTE_UNAVAILABLE = "No NVIDIA GPU detected — CPU / no GPU preference"
_NOTE_UNKNOWN = (
    "NVIDIA-first detection; nvidia-smi not available — unknown on other vendors"
)


def gpu_preferred(gpu: GpuCapability) -> bool:
    """Capability gate: True only when GPU availability is known True."""
    return gpu.available is True


def _subprocess_kwargs() -> dict:
    kwargs: dict = {
        "capture_output": True,
        "text": True,
        "timeout": PROBE_TIMEOUT_SECONDS,
        "check": False,
    }
    if sys.platform == "win32":
        # Avoid flashing a console window during /health probes.
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    return kwargs


def detect_gpu() -> GpuCapability:
    """Probe GPU without raising — missing tooling is a capability signal."""
    try:
        result = subprocess.run(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total",
                "--format=csv,noheader,nounits",
            ],
            **_subprocess_kwargs(),
        )
    except FileNotFoundError:
        return GpuCapability(available=None, name=None, note=_NOTE_UNKNOWN)
    except subprocess.TimeoutExpired:
        return GpuCapability(available=None, name=None, note=_NOTE_UNKNOWN)
    except OSError:
        return GpuCapability(available=None, name=None, note=_NOTE_UNKNOWN)

    if result.returncode != 0:
        return GpuCapability(
            available=False,
            name=None,
            note=_NOTE_UNAVAILABLE,
        )

    names: list[str] = []
    vram_mib: int | None = None
    for line in (result.stdout or "").splitlines():
        raw = line.strip()
        if not raw:
            continue
        # csv: "GPU Name, 8192" (nounits) — name may contain commas rarely.
        if "," in raw:
            name_part, _, mem_part = raw.rpartition(",")
            name = name_part.strip()
            mem_s = mem_part.strip()
        else:
            name, mem_s = raw, ""
        if not name:
            continue
        names.append(name)
        if vram_mib is None and mem_s:
            try:
                vram_mib = int(float(mem_s))
            except ValueError:
                vram_mib = None
    if not names:
        return GpuCapability(
            available=False,
            name=None,
            note=_NOTE_UNAVAILABLE,
        )

    gpu = GpuCapability(
        available=True,
        name=names[0],
        note=None,
        vram_mib=vram_mib,
    )
    # Gate uses available only — name / vram are display + soft-fit only.
    gpu.note = _NOTE_PREFERRED if gpu_preferred(gpu) else _NOTE_UNAVAILABLE
    return gpu
