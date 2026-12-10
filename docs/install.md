# Installation guide

**Supported:** Windows.  
**Not yet:** macOS, Linux.

Meshen is a local desktop search app. You do not need to clone the repo or create a Python venv to use a release build.

## Get the app

1. Go to the [GitHub Releases](https://github.com/max-well-house/AIDesktopSearch/releases) page and download one of:
   - **`Meshen Setup <version>.exe`** (recommended) — installs for your user account with Start menu and desktop shortcuts. Run it and follow the prompts.
   - **`Meshen <version>.exe`** (portable) — no install. Put it somewhere you can find and double-click. It unpacks to a temp folder each launch, so it opens more slowly.
2. GitHub may replace spaces in asset names with dots (`Meshen.Setup.1.1.1.exe`).
3. Unsigned builds may trigger SmartScreen until a code-signing cert is added.

On first launch, Electron starts the bundled FastAPI backend automatically. The search index is stored under the app’s Windows user data folder (not next to the `.exe`).

## First run checklist

1. Launcher opens with the search field focused. With no folders yet, idle shows **Add folder…** (or open Settings → Indexed folders).
2. Add at least one folder you want indexed.
3. Wait for indexing (and optional embedding if Ollama is set up).
4. Type a filename or phrase in the launcher and open a result.

## Optional: Ollama (meaning search + local AI)

Classic filename/content search works **without** Ollama.

For **semantic** (meaning) search and **question answers**:

1. Open Meshen **Settings → Local AI**.
2. Choose **Install local AI engine** — Meshen downloads and opens the official Ollama installer. Complete Windows/UAC as usual.
3. If Ollama is installed but not running, choose **Start Ollama**.
4. Choose **Download models** if prompted (`nomic-embed-text` + `llama3.2:3b`). Wait for progress to finish.
5. Footer **Semantic** turns green when meaning search is ready; **AI** turns ready when the chat model is present.

You do **not** need a terminal for this path. If you skip or cancel, classic search keeps working.

### Advanced (terminal fallback)

Only if the in-app path fails (no admin, offline installer, etc.):

1. Install from [ollama.com/download/windows](https://ollama.com/download/windows), or `winget install --id Ollama.Ollama -e`.
2. Start Ollama from the Start menu / tray.
3. Pull models (PowerShell):

```powershell
ollama pull nomic-embed-text
ollama pull llama3.2:3b
```

4. Settings → **Details**: confirm Ollama, embedding model, and chat model.

Ollama is never bundled with Meshen and is never required for basic search. Research: [research-ollama-setup.md](./research-ollama-setup.md).

## Verify

| Check | Where |
|-------|--------|
| Backend up | Settings → Details → API healthy |
| Classic search | Type a known filename substring with no Ollama |
| Semantic | Footer Semantic green after folders embed |
| Quit clean | Tray → Quit; no leftover Python/uvicorn processes |

## Troubleshooting

| Problem | What to try |
|---------|-------------|
| Backend offline / Settings empty | Quit via tray and relaunch the portable exe. Re-download if the build is corrupt. |
| Alt+Space does nothing | Another app may own the hotkey. Change the shortcut in Settings, or use the **Ctrl+Shift+Space** fallback. |
| Semantic never goes green | Settings → Local AI: install/start Ollama and download models, add/rescan folders, wait for embed queue (Pause if the machine is busy). |
| AI footer stays Offline | Settings → Local AI: install/start Ollama and download `llama3.2:3b`. Classic/semantic still work without it. |
| SmartScreen / antivirus warning | Portable Electron builds are often unsigned; allow the file if you trust the source. |

## Developers

To run from source, see the **Quick start** section in the [README](../README.md) (Python venv + `npm run dev`). Packaging: `npm run package:portable` stages the FastAPI sidecar (Decision #009).
