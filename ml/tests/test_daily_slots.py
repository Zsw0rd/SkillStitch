"""Daily blueprint slot filling (LE-B6)."""
import numpy as np
import pytest

from ml.service import AssessmentRequest, LearningEngine

SQL = {"id": "skill-sql", "name": "SQL Fundamentals"}
PY = {"id": "skill-py", "name": "Python Basics"}


def row(qid, topic, difficulty, objective=None, **extra):
    return {"id": qid, "topics": [topic], "difficulty": difficulty, "prompt": qid, "options": ["a", "b", "c"],
            "correct_index": 0, "explanation": "x", "source_url": "https://example.com",
            **({"taxonomy_objective_id": objective} if objective else {}), **extra}


@pytest.fixture
def make(monkeypatch):
    def build(questions):
        engine = LearningEngine.__new__(LearningEngine)
        engine.questions = questions
        engine.resources = []
        engine.excluded_question_ids = frozenset()
        engine.guide_only_question_ids = frozenset()
        engine.report = {"model": "stub"}
        engine.public_assessment_contexts = {"sql": set(), "python": set()}
        engine.question_vectors = np.ones((len(questions), 2), dtype=np.float32)
        monkeypatch.setattr(engine, "encode_queries", lambda *a, **k: np.ones((1, 2), dtype=np.float32), raising=False)
        return engine
    return build


def slot(kind, count, **extra):
    return {"kind": kind, "count": count, **extra}


def ids(result):
    return [q["id"] for q in result["questions"]]


def by_slot(result):
    out = {}
    for q in result["questions"]:
        out.setdefault(q["slot"], []).append(q["id"])
    return out


def test_misunderstood_serves_different_question_of_same_objective(make):
    engine = make([row("o-a", "sql", 1, "obj.joins"), row("o-b", "sql", 1, "obj.joins"), row("o-c", "sql", 1, "obj.other"), row("w", "sql", 1)])
    result = engine.assessment(AssessmentRequest(skills=[SQL], count=1, recent_question_ids=["o-a"], allow_revision=True,
                                                 slots=[slot("misunderstood", 1, objective_ids=["obj.joins"])]))
    assert ids(result) == ["o-b"] and result["slot_fill"] == {"misunderstood": 0 + 1, "weakness": 0, "retention": 0, "challenge": 0}
    assert result["questions"][0]["slot"] == "misunderstood"


def test_recent_objective_question_is_never_reserved_even_if_only_one(make):
    engine = make([row("o-a", "sql", 1, "obj.joins"), row("w", "sql", 1)])
    result = engine.assessment(AssessmentRequest(skills=[SQL], count=1, recent_question_ids=["o-a"], slots=[slot("retention", 1, objective_ids=["obj.joins"])]))
    assert ids(result) == ["w"] and result["questions"][0]["slot"] != "retention"


def test_spill_order_weakness_then_challenge_then_retention_then_misunderstood(make):
    qs = [row("w0", "sql", 3)] + [row(f"c{i}", "sql", 4) for i in range(3)] + [row("r0", "sql", 5, "o.r"), row("m0", "sql", 5)]
    engine = make(qs)
    # Misunderstood has nothing for its objectives; weakness has one question; challenge (level 4) has three.
    result = engine.assessment(AssessmentRequest(skills=[SQL], count=6, difficulty=3, per_skill_difficulty={"skill-sql": 3}, slots=[
        slot("weakness", 1), slot("misunderstood", 2, objective_ids=["nope"]), slot("retention", 1, objective_ids=["o.r"]), slot("challenge", 2, difficulty_delta=1)]))
    groups = by_slot(result)
    assert groups["weakness"] == ["w0"] and groups["retention"] == ["r0"]
    assert sorted(groups["challenge"]) == ["c0", "c1", "c2"]  # the first spill goes to challenge
    assert groups["open"] == ["m0"]  # then any eligible skill question
    assert "misunderstood" not in groups


def test_no_off_skill_padding(make):
    engine = make([row("s0", "sql", 1), row("p0", "python", 1), row("p1", "python", 1)])
    result = engine.assessment(AssessmentRequest(skills=[SQL], count=5, slots=[slot("weakness", 3), slot("challenge", 2)]))
    assert ids(result) == ["s0"] and result["coverage"] == "limited"
    assert result["questions"][0]["skill_id"] == "skill-sql"


def test_share_cap_applies_when_other_skills_available(make):
    qs = [row(f"s{i}", "sql", 1) for i in range(10)] + [row(f"p{i}", "python", 1) for i in range(10)]
    engine = make(qs)
    result = engine.assessment(AssessmentRequest(skills=[SQL, PY], count=5, slots=[slot("weakness", 3, skill_ids=["skill-sql"]), slot("challenge", 2, skill_ids=["skill-sql"])]))
    counts = {}
    for q in result["questions"]:
        counts[q["skill_id"]] = counts.get(q["skill_id"], 0) + 1
    # cap = ceil(0.4 * 5) = 2 each; the fifth question exceeds a cap only because nothing else is eligible.
    assert len(ids(result)) == 5 and counts["skill-sql"] == 3 and counts["skill-py"] == 2


def test_cap_waived_when_nothing_else_is_eligible(make):
    engine = make([row(f"s{i}", "sql", 1) for i in range(10)])
    result = engine.assessment(AssessmentRequest(skills=[SQL, PY], count=10, slots=[slot("weakness", 10)]))
    assert len(ids(result)) == 10 and result["coverage"] == "full"


def test_difficulty_delta_with_clamp_and_fallback(make):
    engine = make([row("e", "sql", 1), row("h", "sql", 3)])
    result = engine.assessment(AssessmentRequest(skills=[SQL], count=1, difficulty=5, slots=[slot("challenge", 1, difficulty_delta=1)]))
    assert ids(result) == ["h"]
    assert result["difficulty_fallbacks"] == [{"skill_id": "skill-sql", "requested": 5, "served": 3}]


def test_slot_validation():
    with pytest.raises(ValueError):
        AssessmentRequest(skills=[SQL], count=3, slots=[slot("weakness", 2), slot("challenge", 2)])
    with pytest.raises(ValueError):
        AssessmentRequest(skills=[SQL], slots=[slot("weakness", 1)] * 5)
    with pytest.raises(ValueError):
        AssessmentRequest(skills=[SQL], slots=[slot("weakness", 1, difficulty_delta=2)])
    with pytest.raises(ValueError):
        AssessmentRequest(skills=[SQL], slots=[{"kind": "bogus", "count": 1}])


def test_no_slots_leaves_response_unchanged(make):
    engine = make([row("s0", "sql", 1)])
    result = engine.assessment(AssessmentRequest(skills=[SQL], count=1))
    assert "slot_fill" not in result and "slot" not in result["questions"][0]
