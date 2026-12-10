"""Question selection v2: per-skill difficulty, exposure policy, honest coverage."""
import numpy as np
import pytest

from ml.service import AssessmentRequest, LearningEngine

SQL = {"id": "skill-sql", "name": "SQL Fundamentals"}
PY = {"id": "skill-py", "name": "Python Basics"}


def row(qid, topic, difficulty, **extra):
    return {"id": qid, "topics": [topic], "difficulty": difficulty, "prompt": qid, "options": ["a", "b", "c"],
            "correct_index": 0, "explanation": "x", "source_url": "https://example.com", **extra}


@pytest.fixture
def make(monkeypatch):
    def build(questions, vectors=None):
        engine = LearningEngine.__new__(LearningEngine)
        engine.questions = questions
        engine.resources = []
        engine.excluded_question_ids = frozenset()
        engine.guide_only_question_ids = frozenset()
        engine.report = {"model": "stub"}
        engine.public_assessment_contexts = {"sql": set(), "python": set()}
        engine.question_vectors = np.ones((len(questions), 2), dtype=np.float32) if vectors is None else vectors
        monkeypatch.setattr(engine, "encode_queries", lambda *a, **k: np.ones((1, 2), dtype=np.float32), raising=False)
        return engine
    return build


def ids(result):
    return [q["id"] for q in result["questions"]]


def test_recent_ids_never_returned(make):
    engine = make([row(f"s{i}", "sql", 1) for i in range(6)])
    result = engine.assessment(AssessmentRequest(skills=[SQL], count=6, recent_question_ids=["s0", "s1"]))
    assert not {"s0", "s1"} & set(ids(result))
    assert len(ids(result)) == 4 and result["coverage"] == "limited"


def test_allow_revision_falls_back_only_when_pool_empty(make):
    engine = make([row("s0", "sql", 1), row("s1", "sql", 1), row("p0", "python", 1)])
    result = engine.assessment(AssessmentRequest(skills=[SQL, PY], count=3, recent_question_ids=["s0", "s1"], allow_revision=True))
    assert set(ids(result)) == {"s0", "s1", "p0"}
    result = engine.assessment(AssessmentRequest(skills=[SQL, PY], count=3, recent_question_ids=["s0", "s1"]))
    assert ids(result) == ["p0"]
    # Revision does not bring recent items back when fresh ones exist.
    engine = make([row("s0", "sql", 1), row("s1", "sql", 1)])
    result = engine.assessment(AssessmentRequest(skills=[SQL], count=2, recent_question_ids=["s0"], allow_revision=True))
    assert ids(result) == ["s1"]


def test_seen_family_penalty_reorders(make, monkeypatch):
    engine = make([row("a", "sql", 1, family_id="fam"), row("b", "sql", 1)])
    monkeypatch.setattr(np.random, "default_rng", lambda: type("R", (), {"gumbel": lambda s, l, sc, n: np.zeros(n), "shuffle": lambda s, v: None})())
    assert ids(engine.assessment(AssessmentRequest(skills=[SQL], count=2))) == ["a", "b"]
    assert ids(engine.assessment(AssessmentRequest(skills=[SQL], count=2, seen_family_ids=["fam"]))) == ["b", "a"]
    assert ids(engine.assessment(AssessmentRequest(skills=[SQL], count=2, seen_question_ids=["a"]))) == ["b", "a"]
    # Family defaults to the question id.
    assert ids(engine.assessment(AssessmentRequest(skills=[SQL], count=2, seen_family_ids=["b"]))) == ["a", "b"]


def test_per_skill_difficulty_with_fallback_and_min_label(make):
    questions = [row(f"s{i}", "sql", 3) for i in range(3)] + [row(f"p{i}", "python", 4) for i in range(3)] + [row("p-low", "python", 5)]
    engine = make(questions)
    result = engine.assessment(AssessmentRequest(skills=[SQL, PY], count=6, difficulty=3, per_skill_difficulty={"skill-sql": 3, "skill-py": 3}))
    by_skill = {}
    for q in result["questions"]:
        by_skill.setdefault(q["skill_id"], set()).add(q["difficulty"])
    assert by_skill == {"skill-sql": {3}, "skill-py": {4}}
    assert result["difficulty_fallbacks"] == [{"skill_id": "skill-py", "requested": 3, "served": 4}]
    assert result["difficulty"] == 3 and result["difficultyLabel"] == "Intermediate"
    assert result["coverage"] == "full"


def test_top_level_difficulty_is_minimum_served(make):
    engine = make([row("s", "sql", 2), row("p", "python", 5)])
    result = engine.assessment(AssessmentRequest(skills=[SQL, PY], count=2, difficulty=5, per_skill_difficulty={"skill-sql": 5}))
    assert result["difficulty"] == 2 and result["difficultyLabel"] == "Moderate"
    assert result["difficulty_fallbacks"] == [{"skill_id": "skill-sql", "requested": 5, "served": 2}]


def test_nearest_level_ties_go_lower(make):
    engine = make([row("a", "sql", 2), row("b", "sql", 4)])
    result = engine.assessment(AssessmentRequest(skills=[SQL], count=1, difficulty=3))
    assert ids(result) == ["a"] and result["difficulty_fallbacks"][0]["served"] == 2


def test_limited_coverage_returns_fewer_without_padding(make):
    engine = make([row("s0", "sql", 1), row("s1", "sql", 1), row("p0", "python", 1)])
    result = engine.assessment(AssessmentRequest(skills=[SQL], count=5))
    assert sorted(ids(result)) == ["s0", "s1"] and result["coverage"] == "limited"


def test_old_request_shape_plus_new_keys(make):
    engine = make([row("s0", "sql", 1, objective_id="obj"), row("s1", "sql", 1, family_id="f", version=3)])
    result = engine.assessment(AssessmentRequest(skills=[SQL], count=2))
    assert {"questions", "difficulty", "difficultyLabel", "question_source", "unsupported_skills", "model"} <= set(result)
    assert result["coverage"] == "full" and result["difficulty_fallbacks"] == []
    by_id = {q["id"]: q for q in result["questions"]}
    assert by_id["s0"]["family_id"] == "s0" and by_id["s0"]["version"] == 1 and by_id["s0"]["authoring_objective_id"] == "obj" and by_id["s0"]["objective_id"] is None
    assert by_id["s1"]["family_id"] == "f" and by_id["s1"]["version"] == 3 and by_id["s1"]["option_count"] == 3
    assert by_id["s0"]["subskill_id"] is None and "correct_index" in by_id["s0"]


def test_request_validation_bounds():
    with pytest.raises(ValueError):
        AssessmentRequest(skills=[SQL], per_skill_difficulty={"x": 6})
    with pytest.raises(ValueError):
        AssessmentRequest(skills=[SQL], recent_question_ids=["x" * 101])
