# RAG prompts (#74) + session follow-ups (#73)

## Baseline → current

Prompts live in `backend/llm/rag.py` (`SYSTEM_PROMPT`, `build_rag_prompt`).

| Change | Why |
|--------|-----|
| “Not a general chatbot” | Matches Decision #004 / vision — search launcher, not chat UI |
| Sources = facts; earlier Q&A = follow-up resolution only | Stops the model treating prior answers as a second corpus |
| Explicit list completeness + no invented prior answers | Hardens grounded answers (shopping lists, multi-item extracts) |
| Optional “Earlier in this session” block | Append model for clarifications without a transcript UI |

## Caps

- Retrieve: top 3 sources, distance + slack (unchanged Decision #003)
- History: last 5 turns; answers truncated to 500 chars in the prompt
- No DB tables — session memory is renderer-only; Esc / Clear / open-file resets

## Out of scope

- 30-day search/open history → #81
- Chat panel / durable conversation tables
