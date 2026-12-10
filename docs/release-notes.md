# Release notes

## v1.1.1 — Setup installer + Start Ollama fix

Fixes for first run on Windows. Two downloads: the **Setup installer** (recommended) and the **portable** build.

- **Setup installer** — `Meshen Setup 1.1.1.exe` installs per user with Start menu and desktop shortcuts. It starts without unpacking the whole app to a temp folder on every launch, which made the portable slow to open
- **Start Ollama** — starts Ollama's own tray app (or `ollama serve` when no tray app is found) and waits for it. If Meshen still shows Ollama offline afterward, the message says to quit Meshen from the tray and reopen it
- **Standalone Python runtime** — packaged Windows builds now ship Python's embeddable runtime instead of a machine-specific `venv`, so the app runs on PCs without Python installed
- **Updates** — the in-app check now prefers `Meshen Setup <version>.exe` (with fallback to portable)

### Install

- **Recommended:** download `Meshen Setup 1.1.1.exe` and run it. Unsigned builds may trigger SmartScreen until a code-signing cert is added
- **Portable:** download `Meshen 1.1.1.exe`, quit any running Meshen, replace the old file, then launch

### Docs

- [Installation](./install.md)
- [User guide](./user-guide.md)

## v1.1.0 — Local AI

Ask a question in the launcher and get a short answer from your indexed files, with sources you can open. Classic and semantic search still work if you skip AI.

- **Answers with sources** — question-like queries show an Answer plus files you can open (#71, #72)
- **Guided Local AI** — Settings can install or start Ollama and download `nomic-embed-text` and `llama3.2:3b`. No terminal (#133)
- **Follow-ups** — the next question can use the last few answers in this session. Clear, Esc, or opening a file resets that (#73)
- **Chat model** — pick among installed Ollama chat models. Embeddings stay on `nomic-embed-text`. Fit warnings are advisory (#99)
- **Grounded prompts** — answers stay on the cited files (#74)
- **Corpus check** — control questions must cite the right file and must not say the answer was not found when that file was cited (#140, #147)

### Docs

- [Installation](./install.md)
- [User guide](./user-guide.md)

## v1.0.5 — Settings declutter + first-run

Patch release for the Windows portable build.

- **Settings declutter** — clear section rhythm (Preferences → Indexed folders → Corpus status → Details → Privacy → About); folders high; supported-types copy once (#145)
- **First-run empty state** — with zero indexed folders, idle shows **Add folder…** (same pick/scan as Settings); search-first guidance returns once a root exists (#146)

### Docs

- [Installation](./install.md)
- [User guide](./user-guide.md)

## v1.0.4 — Updates, shortcut, status banner

Patch release for the Windows portable build.

- **Check for updates** in Settings — compares to GitHub Releases; opens the release/download page (no silent overwrite) (#137)
- **Custom launcher shortcut** in Settings — change or reset; conflict feedback; persists across restarts (#138)
- **Dismissible status banner** on the launcher for search/open failures and index/embed warnings (#119)

### Docs

- [Installation](./install.md)
- [User guide](./user-guide.md)

## v1.0.3 — Identity + Settings polish

Patch release for the Windows portable build.

- **Shorter Windows identity** — portable artifact stays `Meshen <version>.exe`; File description is **Desktop search**; company **Meshen** (#136)
- **Tray → Reset window size** — restore default 720×480 without Quit (#116)
- **Supported types** documented in Settings / add-folder — content search for TXT, Markdown, DOCX, PDF; other files filename-only (#128)

### Docs

- [Installation](./install.md)
- [User guide](./user-guide.md)
- [Brand identity fields](./brand/README.md)

## v1.0.2 — Tray packaging fix

Critical fix for the Windows portable build.

- **System tray** works again in packaged builds — `icon.ico` is now shipped via `extraResources` (it was missing from 1.0.1, so tray creation failed and Alt+Space hide became one-way)
- Shortcut registration no longer depends on tray succeeding

### Docs

- [Installation](./install.md)
- [User guide](./user-guide.md)

## v1.0.1 — Hotfix

Patch release for the Windows portable build.

- **Alt+Space** while focused no longer opens the Windows system menu; it toggles/hides the launcher as intended
- **Single-instance** — a second launch focuses the existing app instead of stacking processes
- **Quit cleanup** — tray Quit waits for the owned backend process tree to exit so the portable `.exe` can be deleted/replaced without Task Manager

### Docs

- [Installation](./install.md)
- [User guide](./user-guide.md)

## v1.0.0 — Daily Driver

First storeable **classic + semantic** search release for Windows. Add folders, auto index + auto embed, search, open files, Settings, tray/hotkey chrome.

### Highlights (Phases 1–10)

- Electron + React launcher with mosaic idle brand; search-first (Decision #004)
- FastAPI backend lifecycle from Electron (attach or spawn; clean quit)
- Opt-in folder roots, classic FTS (TXT / Markdown / DOCX / PDF), live watch
- Semantic embeddings via optional Ollama (`nomic-embed-text`) + sqlite-vec
- Hybrid search: classic-first escalate/merge; filename-like stays classic-leaning
- Settings home: folders, auto-watch, Start with Windows, Pause, index wipe, version
- Footer capability lights (Semantic live; AI reserved for v1.1)
- Keyboard navigation, dark chrome / scrollbars, portable packaging
- **Packaged FastAPI sidecar** — no developer Python venv for end users (Decision #009 / #111)

### Known limitations

- **Windows only** — macOS / Linux not packaged yet
- **Ollama is optional and external** — classic search works without it; semantic needs Ollama + embed model
- **No RAG / chat answers** — AI light stays off until v1.1 (#70+)
- **No image / OCR search** — planned for v1.2
- PDF page hints do not jump the reader to that page
- Formats beyond TXT / MD / DOCX / PDF are out of scope for v1.0
- Portable build may trigger SmartScreen until signed
- History, favorites, recent-files chrome demoted to nice-to-have

### Docs

- [Installation](./install.md)
- [User guide](./user-guide.md)
