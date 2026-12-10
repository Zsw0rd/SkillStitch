"""Adaptive assessment pool: one skill, all levels, balanced, same eligibility as assessment()."""
import numpy as np
import pytest
from fastapi import HTTPException

from ml.service import AssessmentPoolRequest, AssessmentRequest, LearningEngine

SQL = {"id": "skill-sql", "name": "SQL Fundamentals"}


def row(qid, topic, difficulty, **extra):
    return {"id": qid, "topics": [topic], "difficulty": difficulty, "prompt": qid, "options": ["a", "b", "c", "d"],
            "correct_index": 1, "explanation": "x", "source_url": "https://example.com", **extra}


class NoNoise:
    def gumbel(self, loc, scale, n):
        return np.zeros(n)

    def shuffle(self, values):
        return None


@pytest.fixture
def make(monkeypatch):
    monkeypatch.setattr(np.random, "default_rng", lambda: NoNoise())

    def build(questions, vectors=None, excluded=(), guide_only=()):
        engine = LearningEngine.__new__(LearningEngine)
        engine.questions = questions
        engine.resources = []
        engine.excluded_question_ids = frozenset(excluded)
        engine.guide_only_question_ids = frozenset(guide_only)
        engine.report = {"model": "stub"}
        engine.public_assessment_contexts = {"sql": set(), "python": set()}
        engine.question_vectors = np.ones((len(questions), 2), dtype=np.float32) if vectors is None else vectors
        monkeypatch.setattr(engine, "encode_queries", lambda *a, **k: np.ones((1, 2), dtype=np.float32), raising=False)
        return engine
    return build


def ids(result):
    return [q["id"] for q in result["questions"]]


def bank(levels=(1, 2, 3, 4, 5), subskills=("sql.a", "sql.b", "sql.c"), per=3):
    return [row(f"{s}-{d}-{i}", "sql", d, subskill_id=s) for s in subskills for d in levels for i in range(per)]


def test_all_levels_and_subskills_represented(make):
    engine = make(bank())
    result = engine.assessment_pool(AssessmentPoolRequest(skill=SQL, limit=15))
    assert result["levels_available"] == [1, 2, 3, 4, 5]
    assert len(result["questions"]) == 15 and result["coverage"] == "full"
    by_level = {}
    for q in result["questions"]:
        by_level.setdefault(q["difficulty"], set()).add(q["subskill_id"])
    # Round-robin by level: 3 per level; least-represented subskill first inside each level.
    assert {level: len(subs) for level, subs in by_level.items()} == {1: 3, 2: 3, 3: 3, 4: 3, 5: 3}
    # First five picks walk the levels in order.
    assert [q["difficulty"] for q in result["questions"][:5]] == [1, 2, 3, 4, 5]


def test_keys_and_metadata_match_assessment_shape(make):
    engine = make([row("s0", "sql", 2, objective_id="sql-01", family_id="fam", version=4), row("s1", "sql", 3)])
    pool = {q["id"]: q for q in engine.assessment_pool(AssessmentPoolRequest(skill=SQL))["questions"]}
    fixed = {q["id"]: q for q in engine.assessment(AssessmentRequest(skills=[SQL], count=1, difficulty=2))["questions"]}
    assert set(fixed["s0"]) == set(pool["s0"])
    assert pool["s0"]["correct_index"] == 1 and pool["s0"]["explanation"] == "x"
    assert pool["s0"]["family_id"] == "fam" and pool["s0"]["version"] == 4 and pool["s0"]["option_count"] == 4
    assert pool["s0"]["authoring_objective_id"] == "sql-01" and pool["s0"]["objective_id"] is None
    assert pool["s1"]["family_id"] == "s1" and pool["s1"]["version"] == 1 and pool["s1"]["subskill_id"] is None
    assert pool["s0"]["skill_id"] == "skill-sql" and pool["s0"]["skill_name"] == "SQL Fundamentals"


def test_exclusions_match_skill_assessment(make):
    questions = [row("ok", "sql", 1), row("bad", "sql", 1), row("guide", "sql", 2), row("other", "python", 1), row("recent", "sql", 3)]
    engine = make(questions, excluded={"bad"}, guide_only={"guide"})
    result = engine.assessment_pool(AssessmentPoolRequest(skill=SQL, recent_question_ids=["recent"]))
    assert ids(result) == ["ok"] and result["levels_available"] == [1] and result["coverage"] == "limited"


def test_max_level_caps_the_pool(make):
    engine = make(bank())
    result = engine.assessment_pool(AssessmentPoolRequest(skill=SQL, max_level=2))
    assert result["levels_available"] == [1, 2]
    assert {q["difficulty"] for q in result["questions"]} == {1, 2}


def test_exposure_penalties_reorder_within_level(make):
    engine = make([row("a", "sql", 1, family_id="fam"), row("b", "sql", 1), row("c", "sql", 1)])
    assert ids(engine.assessment_pool(AssessmentPoolRequest(skill=SQL))) == ["a", "b", "c"]
    assert ids(engine.assessment_pool(AssessmentPoolRequest(skill=SQL, seen_family_ids=["fam"]))) == ["b", "c", "a"]
    assert ids(engine.assessment_pool(AssessmentPoolRequest(skill=SQL, seen_question_ids=["b"], seen_family_ids=["fam"]))) == ["c", "a", "b"]


def test_no_coverage_raises_422(make):
    engine = make([row("p0", "python", 1)])
    with pytest.raises(HTTPException) as error:
        engine.assessment_pool(AssessmentPoolRequest(skill=SQL))
    assert error.value.status_code == 422
    with pytest.raises(HTTPException):
        engine.assessment_pool(AssessmentPoolRequest(skill=SQL, recent_question_ids=["p0"]))


def test_limit_respected_without_padding(make):
    engine = make(bank(per=10))
    assert len(engine.assessment_pool(AssessmentPoolRequest(skill=SQL))["questions"]) == 48
    assert len(engine.assessment_pool(AssessmentPoolRequest(skill=SQL, limit=60))["questions"]) == 60
    small = make(bank(levels=(2,), subskills=("sql.a",), per=2))
    result = small.assessment_pool(AssessmentPoolRequest(skill=SQL, limit=10))
    assert len(result["questions"]) == 2 and result["coverage"] == "limited"


def test_request_validation():
    with pytest.raises(ValueError):
        AssessmentPoolRequest(skill=SQL, limit=61)
    with pytest.raises(ValueError):
        AssessmentPoolRequest(skill=SQL, max_level=6)
    with pytest.raises(ValueError):
        AssessmentPoolRequest(skill=SQL, seen_question_ids=["x" * 101])
    with pytest.raises(ValueError):
        AssessmentPoolRequest(skill=SQL, unexpected=True)
