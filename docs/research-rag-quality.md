# RAG faithfulness + retrieve knobs (#147)

Control set: corpus `#140` `expected_rag` (shopping list, Project Phoenix, Amalfi stay).
Chat model: default `llama3.2:3b`. Embed: `nomic-embed-text`.

## Knobs (kept)

Live eval on 2026-12-10 passed **13/13** (`classic` + `semantic` + `--include-rag`) with the current caps in `backend/llm/rag.py`. No knob change — the three control answers were direct and cited the right file.

| Knob | Value | Why it stays |
|------|--------|----------------|
| `RAG_TOP_K` | 3 | Enough for a second near neighbor; these questions needed one file |
| `RAG_MAX_DISTANCE` | 0.48 | Absolute ceiling. Nearest hit is always kept even if it is worse |
| `RAG_MAX_DISTANCE_SLACK` | 0.04 | Drops neighbors farther than best + 0.04 so weak files stay out of the prompt |

Eval asserts (`tools/corpus/eval_search.py --include-rag`):

- Non-empty `answer`
- `must_include` paths appear in citations (else results)
- Cited control answer does **not** refuse (`could not find`, `not found`, and the same family of phrases)

A missing citation is a retrieve miss. A refusal while the right file is cited is a faithfulness miss.

## What the control answers were

- Groceries → milk, eggs, sourdough bread, unsalted butter (`Shopping List.txt`)
- Phoenix → internal ops dashboard for warehouse telemetry (`README.md`)
- Amalfi → stayed near Positano (`vacation-italy.md`)

## Still not a 3B problem to “fix” with retrieve

Multi-page list extract (Charizard-style “name every item”) is a **larger chat model** check. Settings can switch installed models (#99). Do not widen distance or top-k to chase that; it puts weak neighbors back in the prompt.

## Out of scope

- Fine-tuning
- Session history (shipped separately, #73)
- Changing the default chat runtime
