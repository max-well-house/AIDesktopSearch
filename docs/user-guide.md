# User guide

Daily use of Meshen on Windows. For download/setup, see [install.md](./install.md).

## First run

With **no indexed folders**, the idle launcher shows **Add folder…** instead of “start typing.” Pick a folder to begin indexing; search-first idle guidance returns once at least one root exists. Manage folders anytime via Settings → Indexed folders (top-right AppMark).

## Launch and hide

| Action | Result |
|--------|--------|
| Start the portable exe | Launcher opens (or stays in tray if started hidden with Windows) |
| **Launcher shortcut** (default **Alt+Space**) | Show / focus. Change or reset in Settings → Preferences. Falls back to **Ctrl+Shift+Space** if registration fails |
| **Escape** | Dismiss launcher and clear the query; app stays in the tray |
| Tray left-click | Show / hide (keeps the query) |
| Tray → Reset window size | Restore default 720×480 and center (no Quit) |
| Tray → Quit | Exit app and stop the owned backend |

Window size sticks for the session. **Tray → Reset window size** restores 720×480 without quitting; **Quit** still cold-starts at the default next launch.

## Status banner

One dismissible strip on the launcher (explicit **×**). It is not a notification inbox.

| Shown for | Not shown for |
|-----------|----------------|
| Search failure, open-file failure | Soft per-file extract warnings |
| Live watch paused; last embedding error | Routine progress / success toasts |

Settings → Details remains the place for full diagnostics.

## Search

1. Type in the launcher — results appear as you type.
2. **Classic** search matches filenames and indexed text (TXT, Markdown, DOCX, PDF). No Ollama required.
3. **Semantic** (meaning) search runs when vectors exist and Ollama can embed the query. Hybrid routing prefers classic for filename-like queries and escalates/merges when helpful.
4. **Questions** (e.g. “what groceries are on the list?”) can show an inline **answer** with **Sources** you can open — local RAG, only from your indexed files. Filename lookups stay file-only.
5. Arrow keys move the selection; **Enter** opens the selected file (or citation) in the OS default app.
6. PDF hits may show a page number; the app does not jump the PDF reader to that page yet.

Clear the field with the search clear control or Escape (dismiss).

## Settings

Open via the top-right **AppMark** (tooltip: Settings).

| Area | What you can do |
|------|------------------|
| Preferences | Start with Windows; Prefer semantic (footer); Launcher shortcut change/reset |
| Indexed folders | Add / rescan / remove opt-in roots only — nothing is indexed until you choose it. Content search covers TXT, Markdown, DOCX, PDF; other files are filename-only; hidden / junk dirs are skipped |
| Local AI | Install/start Ollama and download default models (no terminal). Skip anytime — classic search still works |
| Corpus status | Short Index / Search summary and last saved / live watching |
| Auto-watch | Per-root toggle: watch for changes vs scan-only |
| Pause / Resume | Shown while the embedding queue is active (or paused) |
| Details | Lab health: API, Ollama, GPU, vector store, embed model |
| Privacy | Wipe the search index (recreates `index.db`; your original files are untouched) |
| About | Product name + version; **Check for updates** opens the GitHub release (download and replace the portable yourself — Quit first) |

## Footer lights

| Light | Meaning |
|-------|---------|
| **Semantic** | Green when meaning search is ready; yellow while preferred but not ready / embedding; off if unavailable |
| **AI** | Ready when Ollama is up and the default chat model (`llama3.2:3b`) is pulled — question-like queries can answer with citations |

## What “AI” means

- Local classic + semantic **search**, plus **question answers** from your indexed files (RAG) when Ollama and the chat model are ready.
- No cloud LLMs. No separate chatbot window. Skip Local AI setup and classic search still works.

See [install.md](./install.md) for guided Ollama setup and [release-notes.md](./release-notes.md) for known limitations.
