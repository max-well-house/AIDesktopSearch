"""Retrieval-augmented generation — retrieve → cap → prompt → citations (#71 / #72).

#73 session follow-ups: optional prior Q&A append (capped). #74 prompt hardening.
"""

from __future__ import annotations

import logging
from typing import Any, Sequence

from llm.chat_model import resolve_chat_model
from llm.client import (
    ChatClientError,
    chat,
    chat_model_available,
)

logger = logging.getLogger(__name__)

# Decision #003: cap context — no whole-PC prompt.
# Tight defaults: fewer, stronger sources beat dumping the corpus into the prompt.
RAG_TOP_K = 3
RAG_MAX_DISTANCE = 0.48
RAG_MAX_DISTANCE_SLACK = 0.04  # keep neighbors within best + slack
RAG_MAX_CONTEXT_CHARS = 4000
RAG_MAX_CHARS_PER_SOURCE = 2000
RAG_CHAT_TIMEOUT_SECONDS = 60.0
RAG_TEMPERATURE = 0.2
# Session follow-ups (#73): keep last N turns; truncate answers for token budget.
RAG_HISTORY_MAX_TURNS = 5
RAG_HISTORY_MAX_ANSWER_CHARS = 500

SYSTEM_PROMPT = (
    "You are Meshen, a local desktop search assistant — not a general chatbot. "
    "Answer ONLY from the numbered Sources for facts about the user's files. "
    "Earlier session Q&A (when present) is only for resolving follow-ups "
    "(pronouns, \"that list\", \"the same file\") — it is not a new source of facts. "
    "Lead with a direct answer in one to three short sentences. "
    "Name the supporting file(s) by filename, not page numbers — "
    "the UI lists sources. "
    "File names help you pick which document to trust; do not add names "
    "or facts that appear only in the filename, not in the source text. "
    "If a source lists multiple items, include every item — do not skip "
    "names in the middle of a list. "
    "If one strong source answers the question, use it — "
    "do not inventory every source or list files that do not help. "
    "Never say you could not find something when a source clearly contains it. "
    "If nothing in the sources answers the question, say so in one sentence. "
    "Do not invent facts, file paths, or prior answers that were not provided."
)


def _compact_text(text: str) -> str:
    """Collapse PDF whitespace so sparse pages do not hide list items."""
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]
    return " ".join(lines).strip()


def _page_rows_for_file(file_id: int) -> list[tuple[int, str]]:
    """All FTS pages for a file, ordered by page number."""
    try:
        from db import connect
    except Exception:  # noqa: BLE001
        return []

    fid = int(file_id)
    with connect() as conn:
        rows = conn.execute(
            """
            SELECT page, text
            FROM file_pages_fts
            WHERE file_id = ?
            ORDER BY page
            """,
            (fid,),
        ).fetchall()
    out: list[tuple[int, str]] = []
    for row in rows:
        text = str(row["text"] or "").strip()
        if not text:
            continue
        page = int(row["page"]) if row["page"] is not None else 1
        out.append((page, text))
    return out


def _source_excerpt(hit: dict, *, max_chars: int) -> tuple[str, list[int]]:
    """
    Build a capped excerpt for one file.

    Multi-page docs: pages in document order, compacted, so list-style PDFs
    (intro on p1, names on later pages) reach the model as a dense list.
    Falls back to embedding text_preview when FTS is empty.

    Returns (excerpt, pages_included). Citation UI should show a page only
    when this list has exactly one page.
    """
    preview = _compact_text(hit.get("text_preview") or "")
    pages = _page_rows_for_file(int(hit["file_id"]))
    if not pages:
        if not preview:
            return "", []
        text = preview if len(preview) <= max_chars else preview[:max_chars].strip()
        hit_page = hit.get("page")
        return text, [int(hit_page)] if hit_page is not None else []

    # Document order — not matched-page-first — so enumerated lists stay
    # complete instead of biasing the model toward the last pages.
    parts: list[str] = []
    used_pages: list[int] = []
    used = 0
    multi = len(pages) > 1
    for page, raw in pages:
        body = _compact_text(raw)
        if not body:
            continue
        piece = f"page {page}: {body}" if multi else body
        if used >= max_chars:
            break
        room = max_chars - used
        if len(piece) > room:
            piece = piece[:room].rstrip()
            if not piece:
                break
            parts.append(piece)
            used_pages.append(page)
            break
        parts.append(piece)
        used_pages.append(page)
        used += len(piece) + 1
    if parts:
        return "\n".join(parts).strip(), used_pages
    if preview:
        text = preview if len(preview) <= max_chars else preview[:max_chars].strip()
        hit_page = hit.get("page")
        return text, [int(hit_page)] if hit_page is not None else []
    return "", []


def citation_page_for_excerpt(pages: list[int]) -> int | None:
    """Show a page on the citation row only when the excerpt is a single page."""
    if len(pages) == 1:
        return int(pages[0])
    return None


def filter_rag_hits(
    ordered: list[dict],
    *,
    top_k: int = RAG_TOP_K,
    max_distance: float = RAG_MAX_DISTANCE,
    slack: float = RAG_MAX_DISTANCE_SLACK,
) -> list[dict]:
    """
    Keep only strong neighbors for the prompt.

    Always keeps the nearest hit when anything matched. Drops hits beyond the
    absolute ceiling or farther than ``best + slack``.
    """
    if not ordered:
        return []
    k = max(1, min(int(top_k), 20))
    best = float(ordered[0]["distance"])
    ceiling = min(float(max_distance), best + float(slack))
    kept = [h for h in ordered if float(h["distance"]) <= ceiling]
    if not kept:
        return ordered[:1]
    return kept[:k]


def retrieve_context(
    query: str,
    *,
    top_k: int = RAG_TOP_K,
    max_chars: int = RAG_MAX_CONTEXT_CHARS,
    max_chars_per_source: int = RAG_MAX_CHARS_PER_SOURCE,
    max_distance: float = RAG_MAX_DISTANCE,
) -> list[dict[str, Any]]:
    """
    Semantic k-NN → distance-filtered, capped source excerpts from FTS pages.

    Returns source dicts: file_id, path, name, extension, page, text, distance.
    Soft-fails to [] when vectors/Ollama embed are unavailable.
    """
    q = (query or "").strip()
    if not q:
        return []

    try:
        from db import connect
        from embeddings.client import EmbedClientError, embed_texts
        from embeddings.store import (
            DEFAULT_EMBED_MODEL,
            knn_chunks,
            vector_store_status,
        )
    except Exception:  # noqa: BLE001
        logger.debug("rag retrieve imports failed", exc_info=True)
        return []

    status = vector_store_status()
    if not status.get("available") or int(status.get("chunk_count") or 0) <= 0:
        return []

    try:
        vectors = embed_texts([q], model=DEFAULT_EMBED_MODEL)
    except EmbedClientError as exc:
        logger.info("rag query embed unavailable: %s", exc)
        return []
    except Exception:  # noqa: BLE001
        logger.exception("rag query embed failed")
        return []

    if not vectors:
        return []

    k = max(1, min(int(top_k), 20))
    try:
        chunk_hits = knn_chunks(
            vectors[0],
            k=min(max(k * 4, 16), 40),
            model_id=DEFAULT_EMBED_MODEL,
        )
    except Exception:  # noqa: BLE001
        logger.exception("rag k-NN failed")
        return []

    if not chunk_hits:
        return []

    # One source per file (best distance); keep page from that chunk.
    best_by_file: dict[int, dict] = {}
    for hit in chunk_hits:
        fid = int(hit["file_id"])
        prev = best_by_file.get(fid)
        if prev is None or float(hit["distance"]) < float(prev["distance"]):
            best_by_file[fid] = hit

    ordered = sorted(
        best_by_file.values(),
        key=lambda h: (float(h["distance"]), int(h["file_id"])),
    )
    ordered = filter_rag_hits(
        ordered,
        top_k=k,
        max_distance=max_distance,
    )
    if not ordered:
        return []

    file_ids = [int(h["file_id"]) for h in ordered]
    placeholders = ",".join("?" * len(file_ids))
    with connect() as conn:
        rows = {
            int(row["id"]): row
            for row in conn.execute(
                f"""
                SELECT id, path, name, extension
                FROM files
                WHERE id IN ({placeholders})
                """,
                file_ids,
            )
        }

    sources: list[dict[str, Any]] = []
    used = 0
    for hit in ordered:
        if used >= max_chars:
            break
        row = rows.get(int(hit["file_id"]))
        if row is None:
            continue
        budget = min(max_chars_per_source, max_chars - used)
        excerpt, excerpt_pages = _source_excerpt(hit, max_chars=budget)
        if not excerpt:
            continue
        cite_page = citation_page_for_excerpt(excerpt_pages)
        sources.append(
            {
                "file_id": int(row["id"]),
                "path": row["path"],
                "name": row["name"],
                "extension": row["extension"],
                "page": cite_page,
                "text": excerpt,
                "distance": float(hit["distance"]),
            }
        )
        used += len(excerpt)
    return sources


def _normalize_history(
    history: Sequence[dict[str, Any]] | None,
) -> list[dict[str, str]]:
    """Keep last N Q&A turns; truncate answers for the prompt budget."""
    if not history:
        return []
    cleaned: list[dict[str, str]] = []
    for raw in history:
        if not isinstance(raw, dict):
            continue
        q = str(raw.get("question") or raw.get("q") or "").strip()
        a = str(raw.get("answer") or raw.get("a") or "").strip()
        if not q or not a:
            continue
        if len(a) > RAG_HISTORY_MAX_ANSWER_CHARS:
            a = a[: RAG_HISTORY_MAX_ANSWER_CHARS].rstrip() + "…"
        cleaned.append({"question": q, "answer": a})
    if len(cleaned) > RAG_HISTORY_MAX_TURNS:
        cleaned = cleaned[-RAG_HISTORY_MAX_TURNS:]
    return cleaned


def build_rag_prompt(
    query: str,
    sources: list[dict[str, Any]],
    history: Sequence[dict[str, Any]] | None = None,
) -> str:
    """Format user message with optional session append + numbered sources (#73/#74)."""
    blocks: list[str] = []
    prior = _normalize_history(history)
    if prior:
        blocks.append(
            "Earlier in this session (resolve follow-ups only; "
            "facts still come from Sources below):"
        )
        for turn in prior:
            blocks.append(f"Q: {turn['question']}")
            blocks.append(f"A: {turn['answer']}")
        blocks.append("")

    blocks.extend(
        [
            f"Question: {(query or '').strip()}",
            "",
            "Instructions: Answer from the strongest relevant source(s) only. "
            "Be direct. Do not summarize sources that do not answer the question. "
            "If a source lists multiple items, include every item. "
            "Do not cite page numbers in the answer. "
            "If this question refers to earlier Q&A above, carry that reference "
            "forward — then ground every fact in Sources.",
            "",
            "Sources:",
        ]
    )
    for i, src in enumerate(sources, start=1):
        loc = src.get("name") or src.get("path") or f"source-{i}"
        page = src.get("page")
        header = f"[{i}] {loc}"
        if page is not None:
            header += f" (page {page})"
        path = src.get("path")
        if path and path != loc:
            header += f"\nPath: {path}"
        blocks.append(header)
        blocks.append(src.get("text") or "")
        blocks.append("")
    blocks.append("Answer:")
    return "\n".join(blocks).strip()


def citations_from_sources(sources: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Openable citation rows for the launcher (#72)."""
    out: list[dict[str, Any]] = []
    for src in sources:
        out.append(
            {
                "id": int(src["file_id"]),
                "path": src["path"],
                "name": src["name"],
                "extension": src.get("extension"),
                "page": src.get("page"),
                "match": "citation",
            }
        )
    return out


def run_rag(
    query: str,
    *,
    top_k: int = RAG_TOP_K,
    model: str | None = None,
    history: Sequence[dict[str, Any]] | None = None,
) -> dict[str, Any] | None:
    """
    Full RAG: retrieve → cap → chat → answer + citations.

    Returns None when chat/retrieve soft-fail (Decision #003). Never raises
    for missing Ollama — callers keep classic/semantic results.
    """
    q = (query or "").strip()
    if not q:
        return None

    resolved = (model or "").strip() or resolve_chat_model()
    if not chat_model_available(resolved):
        logger.info("rag skipped: chat model %s unavailable", resolved)
        return None

    sources = retrieve_context(q, top_k=top_k)
    if not sources:
        logger.info("rag skipped: no retrieved sources for %r", q[:80])
        return None

    prompt = build_rag_prompt(q, sources, history=history)
    try:
        answer = chat(
            prompt,
            system=SYSTEM_PROMPT,
            model=resolved,
            timeout=RAG_CHAT_TIMEOUT_SECONDS,
            temperature=RAG_TEMPERATURE,
        )
    except ChatClientError as exc:
        logger.info("rag chat failed: %s", exc)
        return None
    except Exception:  # noqa: BLE001
        logger.exception("rag chat unexpected failure")
        return None

    if not answer:
        return None

    return {
        "answer": answer,
        "citations": citations_from_sources(sources),
        "model": resolved,
        "source_count": len(sources),
    }
