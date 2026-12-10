"""Corpus eval_search RAG citation matching (#140b)."""

import importlib.util
import sys
from pathlib import Path

_EVAL_PATH = Path(__file__).resolve().parents[1] / "tools" / "corpus" / "eval_search.py"


def _load_eval():
    spec = importlib.util.spec_from_file_location("corpus_eval_search", _EVAL_PATH)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules["corpus_eval_search"] = mod
    spec.loader.exec_module(mod)
    return mod


eval_mod = _load_eval()


def test_hit_paths_include_citations():
    payload = {
        "results": [{"path": r"C:\corpus\other.txt"}],
        "citations": [{"path": r"C:\corpus\Documents\Shopping List.txt"}],
        "answer": "Sourdough and milk.",
    }
    paths = eval_mod._hit_paths(payload, include_citations=True)
    assert any(p.endswith("Shopping List.txt") for p in paths)
    assert any(p.endswith("other.txt") for p in paths)


def test_evaluate_rag_requires_answer_and_citation(tmp_path, monkeypatch):
    corpus = tmp_path / "Documents"
    corpus.mkdir()
    target = corpus / "Shopping List.txt"
    target.write_text("eggs", encoding="utf-8")
    corpus_root = tmp_path

    def fake_search(_base, _query, **_k):
        return {
            "answer": "Eggs and milk.",
            "citations": [{"path": str(target)}],
            "results": [{"path": str(target)}],
            "mode": "auto",
            "stages_skipped": [],
        }

    monkeypatch.setattr(eval_mod, "_search", fake_search)
    ok, msg = eval_mod._evaluate_entry(
        "What groceries are on the shopping list?",
        {
            "must_include": ["Documents/Shopping List.txt"],
            "mode": "rag",
        },
        base_url="http://127.0.0.1:8000",
        corpus_root=corpus_root,
        default_mode="rag",
    )
    assert ok, msg


def test_evaluate_rag_fails_on_false_not_found(tmp_path, monkeypatch):
    corpus = tmp_path / "Documents"
    corpus.mkdir()
    target = corpus / "Shopping List.txt"
    target.write_text("eggs", encoding="utf-8")

    def fake_search(_base, _query, **_k):
        return {
            "answer": "I could not find a shopping list in the sources.",
            "citations": [{"path": str(target)}],
            "results": [{"path": str(target)}],
            "mode": "auto",
            "stages_skipped": [],
        }

    monkeypatch.setattr(eval_mod, "_search", fake_search)
    ok, msg = eval_mod._evaluate_entry(
        "What groceries are on the shopping list?",
        {"must_include": ["Documents/Shopping List.txt"], "mode": "rag"},
        base_url="http://127.0.0.1:8000",
        corpus_root=tmp_path,
        default_mode="rag",
    )
    assert not ok
    assert "false not-found" in msg


def test_evaluate_rag_fails_without_answer(tmp_path, monkeypatch):
    monkeypatch.setattr(
        eval_mod,
        "_search",
        lambda *_a, **_k: {
            "answer": None,
            "citations": [],
            "results": [],
            "mode": "auto",
            "stages_skipped": ["llm"],
        },
    )
    ok, msg = eval_mod._evaluate_entry(
        "What groceries are on the shopping list?",
        {"must_include": ["Documents/Shopping List.txt"], "mode": "rag"},
        base_url="http://127.0.0.1:8000",
        corpus_root=tmp_path,
        default_mode="rag",
    )
    assert not ok
    assert "no answer" in msg
