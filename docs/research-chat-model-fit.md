# Chat model fit (#99)

## Defaults

| Role | Model | Notes |
|------|--------|--------|
| Embed | `nomic-embed-text` | Locked for normal use — switching would require corpus re-embed |
| Chat (recommended) | `llama3.2:3b` | Fits Decision #003 primary profile (16GB RAM + ~8GB VRAM) |

## Signals

- Installed tags from Ollama `GET /api/tags` (chat-like names only; embed tags filtered)
- GPU: `capabilities.gpu.available` + optional `vram_mib` from `nvidia-smi`
- Parameter size parsed from the tag (`:3b`, `:7b`, `:70b`, …)

## Soft tiers (advisory)

| Tier | Heuristic | Copy intent |
|------|-----------|-------------|
| `ok` | ≤~3.5B, or ≤~8.5B with GPU | Likely fine |
| `tight` | Mid-size without headroom | May be slow — OK to try |
| `not_recommended` | ≥~14B without strong VRAM, or huge | Likely too heavy |
| `unknown` | No size in tag | Guess carefully |

Fit checks are **advisory**. They do not guarantee the machine will stay snappy.

## Product rules

- Settings lists **installed** chat models only (no auto-pull catalog in this issue)
- App stays usable if the selected model is missing — classic + semantic search still work; AI degrades clearly via `chat_ready`
