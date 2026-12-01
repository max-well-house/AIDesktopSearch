"""RAG retrieve / prompt / soft-fail (#71 / #72)."""

from unittest.mock import patch

import pytest

from llm.rag import (
    RAG_MAX_CONTEXT_CHARS,
    build_rag_prompt,
    citation_page_for_excerpt,
    citations_from_sources,
    filter_rag_hits,
    retrieve_context,
    run_rag,
)
from search import execute_search, is_question_like, run_llm


@pytest.fixture()
def temp_db(tmp_path, monkeypatch):
    from db import init_db

    db_path = tmp_path / "test-index.db"
    monkeypatch.setenv("AIDESKTOP_DB", str(db_path))
    init_db(db_path)
    return db_path


def test_is_question_like():
    assert is_question_like("What groceries are on the list?")
    assert is_question_like("what is in the shopping list")
    assert is_question_like("summarize my vacation notes")
    assert is_question_like("Explain the recipe")
    assert is_question_like("sourdough bread?")
    assert not is_question_like("invoice.pdf")
    assert not is_question_like("pokemon")
    assert not is_question_like("fire dragon")
    assert not is_question_like("")


def test_build_rag_prompt_includes_sources_and_caps_header():
    sources = [
        {
            "file_id": 1,
            "path": "/docs/Shopping List.txt",
            "name": "Shopping List.txt",
            "page": 1,
            "text": "sourdough milk eggs",
        }
    ]
    prompt = build_rag_prompt("What groceries are listed?", sources)
    assert "Question: What groceries are listed?" in prompt
    assert "strongest relevant source" in prompt
    assert "Do not cite page numbers" in prompt
    assert "include every item" in prompt
    assert "[1] Shopping List.txt (page 1)" in prompt
    assert "sourdough milk eggs" in prompt
    assert prompt.strip().endswith("Answer:")


def test_build_rag_prompt_appends_session_history():
    sources = [
        {
            "file_id": 1,
            "path": "/docs/list.txt",
            "name": "list.txt",
            "page": 1,
            "text": "milk eggs",
        }
    ]
    prompt = build_rag_prompt(
        "Anything perishable?",
        sources,
        history=[
            {
                "question": "What is on my shopping list?",
                "answer": "Milk and eggs from list.txt.",
            }
        ],
    )
    assert "Earlier in this session" in prompt
    assert "What is on my shopping list?" in prompt
    assert "Milk and eggs from list.txt." in prompt
    assert "Question: Anything perishable?" in prompt
    assert "carry that reference" in prompt

def test_filter_rag_hits_keeps_near_best_only():
    ordered = [
        {"file_id": 1, "distance": 0.40},
        {"file_id": 2, "distance": 0.44},
        {"file_id": 3, "distance": 0.51},
        {"file_id": 4, "distance": 0.55},
    ]
    kept = filter_rag_hits(ordered, top_k=3, max_distance=0.48, slack=0.06)
    assert [h["file_id"] for h in kept] == [1, 2]


def test_filter_rag_hits_default_slack_drops_farther_neighbor():
    ordered = [
        {"file_id": 1, "distance": 0.42},
        {"file_id": 2, "distance": 0.47},  # > best + 0.04 default slack
    ]
    kept = filter_rag_hits(ordered, top_k=3, max_distance=0.48)
    assert [h["file_id"] for h in kept] == [1]


def test_compact_text_collapses_sparse_pdf_pages():
    from llm.rag import _compact_text

    assert _compact_text(" \n \nVenusaur \n \n ") == "Venusaur"
    assert _compact_text("a\n\nb") == "a b"


def test_source_excerpt_expands_multipage_file(temp_db):
    from db import connect
    from llm.rag import _source_excerpt

    with connect() as conn:
        conn.execute(
            "INSERT INTO roots (path, added_at) VALUES (?, ?)",
            ("/tmp/root", "2026-01-01T00:00:00Z"),
        )
        conn.execute(
            """
            INSERT INTO files (id, root_id, path, name, extension, size, mtime, indexed_at)
            VALUES (1, 1, '/tmp/root/Charizard.pdf', 'Charizard.pdf', 'pdf', 1, 1.0, '2026-01-01T00:00:00Z')
            """
        )
        conn.execute(
            "INSERT INTO file_pages_fts (text, file_id, page) VALUES (?, 1, 1)",
            ("intro with pokemon names on each page",),
        )
        conn.execute(
            "INSERT INTO file_pages_fts (text, file_id, page) VALUES (?, 1, 2)",
            ("\n\n\nVenusaur\n\n\n",),
        )
        conn.execute(
            "INSERT INTO file_pages_fts (text, file_id, page) VALUES (?, 1, 3)",
            ("\n\nBlastoise\n",),
        )
        conn.commit()

    text, excerpt_pages = _source_excerpt(
        {"file_id": 1, "page": 1, "text_preview": "intro"},
        max_chars=2000,
    )
    assert "pokemon names" in text
    assert "Venusaur" in text
    assert "Blastoise" in text
    assert "page 2: Venusaur" in text
    assert "page 3: Blastoise" in text
    assert excerpt_pages == [1, 2, 3]
    assert citation_page_for_excerpt(excerpt_pages) is None
    assert citation_page_for_excerpt([4]) == 4
    assert citation_page_for_excerpt([]) is None


def test_filter_rag_hits_always_keeps_nearest():
    ordered = [
        {"file_id": 9, "distance": 0.60},
        {"file_id": 8, "distance": 0.70},
    ]
    kept = filter_rag_hits(ordered, top_k=3, max_distance=0.48, slack=0.06)
    assert [h["file_id"] for h in kept] == [9]


def test_citations_from_sources():
    sources = [
        {
            "file_id": 7,
            "path": "/a/b.md",
            "name": "b.md",
            "extension": "md",
            "page": 2,
            "text": "x",
        }
    ]
    cites = citations_from_sources(sources)
    assert cites == [
        {
            "id": 7,
            "path": "/a/b.md",
            "name": "b.md",
            "extension": "md",
            "page": 2,
            "match": "citation",
        }
    ]


def test_run_rag_soft_fails_without_chat_model(temp_db):
    with patch("llm.rag.chat_model_available", return_value=False):
        assert run_rag("What is on the list?") is None


def test_run_rag_soft_fails_without_sources(temp_db):
    with patch("llm.rag.chat_model_available", return_value=True):
        with patch("llm.rag.retrieve_context", return_value=[]):
            assert run_rag("What is on the list?") is None


def test_run_rag_success_mocked(temp_db):
    sources = [
        {
            "file_id": 1,
            "path": "/docs/list.txt",
            "name": "list.txt",
            "extension": "txt",
            "page": 1,
            "text": "sourdough and milk",
            "distance": 0.1,
        }
    ]
    with patch("llm.rag.chat_model_available", return_value=True):
        with patch("llm.rag.retrieve_context", return_value=sources):
            with patch("llm.rag.chat", return_value="Sourdough and milk.") as chat_mock:
                out = run_rag("What groceries are listed?")

    assert out is not None
    assert out["answer"] == "Sourdough and milk."
    assert out["citations"][0]["path"] == "/docs/list.txt"
    assert out["citations"][0]["match"] == "citation"
    assert chat_mock.call_count == 1
    assert chat_mock.call_args.kwargs.get("temperature") == 0.2
    # Context must be capped somewhere in the pipeline.
    assert RAG_MAX_CONTEXT_CHARS >= 1000


def test_execute_search_skips_llm_for_filename(temp_db, monkeypatch):
    from indexer import ensure_root, replace_root_files

    folder = temp_db.parent / "docs"
    folder.mkdir()
    path = folder / "invoice.pdf"
    path.write_text("x", encoding="utf-8")
    root_id = ensure_root(folder)
    replace_root_files(root_id, [path])

    def boom_llm(*_a, **_k):
        raise AssertionError("run_llm must not run for filename-like queries")

    monkeypatch.setattr("search.routing.run_llm", boom_llm)
    monkeypatch.setattr("search.routing._chat_ready", lambda: True)
    payload = execute_search("invoice.pdf", mode="auto")
    assert payload["answer"] is None
    assert payload["citations"] == []
    assert "llm" in payload["stages_skipped"]


def test_execute_search_attaches_rag_for_questions(temp_db, monkeypatch):
    monkeypatch.setattr("search.routing.run_classic", lambda *_a, **_k: [])
    monkeypatch.setattr("search.routing.run_semantic", lambda *_a, **_k: [
        {
            "id": 99,
            "path": "/noise/other.md",
            "name": "other.md",
            "extension": "md",
            "size": 1,
            "mtime": 1.0,
            "root_id": 1,
            "page": 1,
            "match": "semantic",
        }
    ])
    monkeypatch.setattr("search.routing._vectors_ready", lambda: True)
    monkeypatch.setattr("search.routing._chat_ready", lambda: True)
    monkeypatch.setattr(
        "search.routing.run_llm",
        lambda *_a, **_k: {
            "answer": "Eggs and milk.",
            "citations": [
                {
                    "id": 1,
                    "path": "/docs/Shopping List.txt",
                    "name": "Shopping List.txt",
                    "extension": "txt",
                    "page": 1,
                    "match": "citation",
                }
            ],
        },
    )
    payload = execute_search("What groceries are on the shopping list?", mode="auto")
    assert payload["answer"] == "Eggs and milk."
    assert len(payload["citations"]) == 1
    assert "llm" not in payload["stages_skipped"]
    # File rows collapse to citations — no semantic flood.
    assert [h["name"] for h in payload["results"]] == ["Shopping List.txt"]
    assert payload["count"] == 1


def test_execute_search_skips_rag_when_chat_offline(temp_db, monkeypatch):
    monkeypatch.setattr("search.routing.run_classic", lambda *_a, **_k: [])
    monkeypatch.setattr("search.routing._vectors_ready", lambda: False)
    monkeypatch.setattr("search.routing._chat_ready", lambda: False)

    def boom_llm(*_a, **_k):
        raise AssertionError("run_llm must not run when chat offline")

    monkeypatch.setattr("search.routing.run_llm", boom_llm)
    payload = execute_search("What is on the list?", mode="auto")
    assert payload["answer"] is None
    assert "llm" in payload["stages_skipped"]


def test_run_llm_returns_none_on_failure(temp_db):
    with patch("llm.rag.run_rag", return_value=None):
        assert run_llm("What?") is None


def test_retrieve_context_respects_char_cap(temp_db, monkeypatch):
    """Even with many hits, total excerpt length stays under the cap."""
    from embeddings.store import DEFAULT_EMBED_DIM

    long = "word " * 800
    fake_hits = [
        {
            "chunk_id": i,
            "file_id": i,
            "page": 1,
            "chunk_index": 0,
            "text_preview": long[:500],
            "model_id": "nomic-embed-text",
            "distance": 0.1 * i,
        }
        for i in range(1, 8)
    ]

    monkeypatch.setattr(
        "embeddings.store.vector_store_status",
        lambda: {"available": True, "chunk_count": 10},
    )
    monkeypatch.setattr(
        "embeddings.client.embed_texts",
        lambda *_a, **_k: [[0.0] * DEFAULT_EMBED_DIM],
    )
    monkeypatch.setattr("embeddings.store.knn_chunks", lambda *_a, **_k: fake_hits)

    class FakeFiles:
        def __enter__(self):
            return self

        def __exit__(self, *_a):
            return False

        def execute(self, _sql, params=()):
            return [
                {
                    "id": fid,
                    "path": f"/f/{fid}.txt",
                    "name": f"{fid}.txt",
                    "extension": "txt",
                }
                for fid in params
            ]

    # retrieve_context uses db.connect for file metadata; page text is stubbed.
    monkeypatch.setattr("db.connect", FakeFiles)
    monkeypatch.setattr(
        "llm.rag._page_rows_for_file",
        lambda *_a, **_k: [(1, long)],
    )

    sources = retrieve_context(
        "what about words",
        top_k=6,
        max_chars=2000,
        max_chars_per_source=500,
    )
    assert sources
    total = sum(len(s["text"]) for s in sources)
    assert total <= 2000
