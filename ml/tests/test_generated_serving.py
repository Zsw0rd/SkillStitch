"""Approved generated items enter the bank only behind ML_GENERATED_QUESTIONS=1 and a verified hash."""
import json

import numpy as np

from ml import generated_serving as gs
from ml.service import AssessmentRequest, LearningEngine

SQL = {"id": "skill-sql", "name": "SQL Fundamentals"}


def item(n, **extra):
    base = {"id": f"gen-sql-{n:016x}", "topic": "sql", "subskill_id": "sql.joins", "objective_id": "sql.joins.inner", "type": "code_output",
            "difficulty": 3, "prompt": "What is returned?", "code": "SELECT 1;\nSELECT 2;", "options": ["a", "b"], "correct_index": 1,
            "explanation": "e", "option_feedback": ["x", "y"], "sources": [{"title": "t", "url": "https://example.com/a"}],
            "status": "approved", "eligible": True, "provenance": "machine_verified", "version": 1, "family_id": "fam-1"}
    return {**base, **extra}


class Stub:
    def encode(self, texts, **_):
        return np.tile(np.array([[1.0, 0.0]], dtype=np.float32), (len(texts), 1))


def engine_with(questions):
    engine = LearningEngine.__new__(LearningEngine)
    engine.questions = questions
    engine.question_vectors = np.ones((len(questions), 2), dtype=np.float32)
    return engine


def export(tmp_path, items):
    (tmp_path / "approved.jsonl").write_text("\n".join(json.dumps(i) for i in items), encoding="utf8")
    return gs.export_serving(Stub(), directory=tmp_path)


def base_rows():
    return [{"id": "b0", "topics": ["sql"], "difficulty": 1, "prompt": "p", "options": ["a", "b"], "correct_index": 0, "explanation": "x", "source_url": "https://example.com"}]


def test_export_filters_and_converts(tmp_path):
    report = export(tmp_path, [item(1), item(2, eligible=False), item(3, status="rejected"), item(4, code=None)])
    assert report["exported"] == 2
    rows = json.loads((tmp_path / "serving.json").read_text(encoding="utf8"))["rows"]
    first = rows[0]
    assert first["prompt"] == "What is returned?\n\nSELECT 1;\nSELECT 2;" and "```" not in first["prompt"]
    assert first["topics"] == ["sql"] and first["taxonomy_objective_id"] == "sql.joins.inner" and first["generation_status"] == "machine_verified"
    assert first["source_url"] == "https://example.com/a" and first["family_id"] == "fam-1"


def test_flag_off_leaves_bank_unchanged(tmp_path):
    export(tmp_path, [item(1)])
    engine = engine_with(base_rows())
    assert gs.append_to_engine(engine, tmp_path, env={}) == 0
    assert len(engine.questions) == 1 and len(engine.question_vectors) == 1


def test_flag_on_appends_and_rows_are_selectable_at_their_difficulty(tmp_path, monkeypatch):
    export(tmp_path, [item(1)])
    engine = engine_with(base_rows())
    assert gs.append_to_engine(engine, tmp_path, env={"ML_GENERATED_QUESTIONS": "1"}) == 1
    assert len(engine.questions) == 2 and engine.question_vectors.shape == (2, 2)
    engine.resources, engine.excluded_question_ids, engine.guide_only_question_ids = [], frozenset(), frozenset()
    engine.report, engine.public_assessment_contexts = {"model": "stub"}, {"sql": set(), "python": set()}
    monkeypatch.setattr(engine, "encode_queries", lambda *a, **k: np.ones((1, 2), dtype=np.float32), raising=False)
    result = engine.assessment(AssessmentRequest(skills=[SQL], count=1, difficulty=3, per_skill_difficulty={"skill-sql": 3}))
    q = result["questions"][0]
    assert q["id"].startswith("gen-sql-") and q["objective_id"] == "sql.joins.inner" and q["generation_status"] == "machine_verified"


def test_hash_mismatch_is_skipped(tmp_path):
    export(tmp_path, [item(1)])
    path = tmp_path / "serving.json"
    doc = json.loads(path.read_text(encoding="utf8"))
    doc["rows"][0]["correct_index"] = 0
    path.write_text(json.dumps(doc), encoding="utf8")
    engine = engine_with(base_rows())
    assert gs.append_to_engine(engine, tmp_path, env={"ML_GENERATED_QUESTIONS": "1"}) == 0
    assert len(engine.questions) == 1


def test_missing_files_and_duplicate_ids_are_skipped(tmp_path):
    engine = engine_with(base_rows())
    assert gs.append_to_engine(engine, tmp_path, env={"ML_GENERATED_QUESTIONS": "1"}) == 0
    export(tmp_path, [item(1)])
    engine = engine_with([{**base_rows()[0], "id": item(1)["id"]}])
    assert gs.append_to_engine(engine, tmp_path, env={"ML_GENERATED_QUESTIONS": "1"}) == 0
