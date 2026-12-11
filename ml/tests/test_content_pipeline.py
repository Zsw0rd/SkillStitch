import json

import pytest

from ml.content_pipeline import batches, dedupe, quality, schema, verify

TAX = {"python": {"python.basics": {"python.basics.sums"}}}


def make(prompt="What does this snippet print when it runs?", options=("6", "7", "8", "9"), **over):
    item = {"topic": "python", "subskill_id": "python.basics", "objective_id": "python.basics.sums",
            "type": "code_output", "difficulty": 2, "prompt": prompt, "options": list(options), "correct_index": 0,
            "explanation": "range(4) yields 0..3 and their sum is 6 because addition accumulates.",
            "option_feedback": ["Correct.", "Off by one.", "Too high.", "Too high."],
            "sources": [{"title": "Python docs", "url": "https://docs.python.org/3/"}],
            "code": "print(sum(range(4)))"}
    item.update(over)
    return item


def with_id(item):
    item["id"] = schema.make_item_id(item["topic"], item["prompt"], item["options"])
    return item


def test_schema_accepts_good_and_rejects_bad():
    assert schema.validate_item(with_id(make()), TAX) == []
    assert "taxonomy_missing" in schema.validate_item(make(), {})
    for bad in (make(correct_index=9), make(options=["a", "a"]), make(difficulty=6), make(type="essay"),
                make(sources=[{"title": "x", "url": "http://x.com"}]), make(option_feedback=["x"]),
                make(extra=1), make(subskill_id="python.nope"), make(id="gen-python-123")):
        assert schema.hard_errors(schema.validate_item(bad, TAX)), bad


def test_length_bias_and_other_flags():
    biased = make(options=["a much much longer answer text here", "short", "tiny", "mid"])
    assert "answer_length_bias" in quality.item_flags(biased)
    assert "all_none_of_above" in quality.item_flags(make(options=["x1", "All of the above", "y2", "z3"]))
    assert "negative_wording_unemphasised" in quality.item_flags(make(prompt="Which is not a valid python keyword here?"))
    assert "option_overlap" in quality.item_flags(make(options=["Use the list comprehension here now", "use the list comprehension here now!", "c", "d"]))
    skew = [make(correct_index=0) for _ in range(20)]
    assert quality.batch_flags(skew)


def test_dedupe_exact_against_real_bank():
    from ml.career_catalogue import load_learning_content
    bank = load_learning_content()[1]
    real = bank[0]
    idx = dedupe.DedupeIndex().add_many(bank)
    item = make(prompt=real["prompt"], options=list(reversed(real["options"])))
    assert idx.check(item)["exact"] == str(real["id"])


def test_python_verify():
    assert verify.verify_python(make())["passed"]
    assert not verify.verify_python(make(correct_index=1))["passed"]
    for code in ("import os\nprint(1)", "print(open('x').read())", "eval('1')", "print(().__class__)"):
        res = verify.verify_python(make(code=code))
        assert not res["passed"] and res["output"].startswith("refused"), code
    assert verify.verify_python(make(code="while True: pass"))["output"] == "timeout"


def test_sql_and_numerical_verify():
    item = make(type="mcq", fixture_sql="create table t(a int); insert into t values (1),(2),(3);",
                query="select sum(a) from t", options=["6", "3"], option_feedback=["a", "b"])
    del item["code"]
    assert verify.verify_sql(item)["passed"]
    assert not verify.verify_sql(dict(item, correct_index=1))["passed"]
    assert not verify.verify_sql(dict(item, query="drop table t"))["passed"]
    num = make(type="numerical", check_expression="2**3 + 1", options=["9", "8"], option_feedback=["a", "b"])
    assert verify.verify_numerical(num)["passed"]
    assert not verify.verify_numerical(dict(num, check_expression="__import__('os')"))["passed"]


@pytest.fixture
def root(tmp_path, monkeypatch):
    monkeypatch.setattr(batches, "DATA_ROOT", tmp_path)
    return tmp_path


def jsonl(path, rows):
    path.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf8")
    return path


def run_batch(root, answer=0, verdict="approve", item=None):
    bid = batches.create_batch("python", ["python.basics.sums"], 1, "gen-a")
    item = item or make()
    assert batches.ingest_drafts(bid, jsonl(root / "d.jsonl", [item]))["added"] == 1
    packet = batches.blind_solve_packet(bid).read_text(encoding="utf8")
    row = json.loads(packet)
    assert set(row) == {"id", "prompt", "code", "options"}
    batches.ingest_blind_solutions(bid, jsonl(root / "b.jsonl", [{"id": row["id"], "answer_index": answer, "confidence": 0.9, "solver": "s1"}]))
    batches.ingest_reviews(bid, jsonl(root / "r.jsonl", [{"id": row["id"], "verdict": verdict, "flags": [], "reviewer": "r1"}]))
    return bid, row["id"]


def test_happy_path_and_idempotent(root):
    bid, iid = run_batch(root)
    res = batches.finalize(bid, TAX, bank=[])
    assert res["accepted"] == 1 and res["newly_appended"] == 1
    rows = [json.loads(l) for l in (root / "approved.jsonl").read_text(encoding="utf8").splitlines()]
    assert [r["id"] for r in rows] == [iid] and rows[0]["provenance"] == "machine_verified"
    again = batches.finalize(bid, TAX, bank=[])
    assert again["accepted"] == 1 and again["newly_appended"] == 0
    assert len((root / "approved.jsonl").read_text(encoding="utf8").splitlines()) == 1
    assert batches.report()["by_provenance"] == {"machine_verified": 1}


def test_blind_disagreement_needs_review(root):
    bid, _ = run_batch(root, answer=2)
    res = batches.finalize(bid, TAX, bank=[])
    assert res["accepted"] == 0 and res["needs_review"].get("blind_disagree") == 1
    assert not (root / "approved.jsonl").exists()


def test_provisional_and_rejected_review(root):
    plain = make(type="mcq", prompt="Which statement about Python lists is accurate overall?",
                 options=["Lists are mutable", "Lists are immutable", "Lists are hashable", "Lists are fixed size"])
    del plain["code"]
    bid, _ = run_batch(root, item=plain)
    batches.finalize(bid, TAX, bank=[])
    assert batches.report()["by_provenance"] == {"machine_reviewed_provisional": 1}


def test_verify_failure_and_duplicate_rejected(root):
    bid, _ = run_batch(root, item=make(correct_index=1))
    assert batches.finalize(bid, TAX, bank=[])["rejected"] == {"deterministic_failed": 1}
    bid2, _ = run_batch(root)
    bank = [{"id": "q1", "prompt": make()["prompt"], "options": ["9", "8", "7", "6"]}]
    assert batches.finalize(bid2, TAX, bank=bank)["rejected"] == {"duplicate_exact": 1}


def test_missing_taxonomy_never_approved(root):
    bid, _ = run_batch(root)
    res = batches.finalize(bid, {}, bank=[])
    assert res["accepted"] == 0 and res["needs_review"].get("taxonomy_missing") == 1


def test_check_drafts_reports_gate_failures_without_touching_batches(root):
    good = make()
    wrong_key = make(prompt="What does this other snippet print when it runs?", correct_index=1)
    off_taxonomy = make(prompt="What does this third snippet print when it runs?", objective_id="python.basics.nope")
    res = batches.check_drafts(jsonl(root / "d.jsonl", [good, wrong_key, off_taxonomy]), taxonomy_index=TAX)
    assert res["rows"] == 3 and res["ok"] == 1
    by_line = {p["line"]: p["issues"] for p in res["problems"]}
    assert any(i.startswith("deterministic_failed:python") for i in by_line[2])
    assert any("not under subskill" in i for i in by_line[3])
    assert not (root / "batches").exists()


def test_difficulty_outside_objective_levels_needs_review(root):
    levels = {"python.basics.sums": (1, 2)}
    assert schema.level_flags(make(difficulty=2), levels) == []
    assert schema.level_flags(make(difficulty=4), levels) == ["difficulty_outside_objective_levels"]
    bid, iid = run_batch(root, item=make(difficulty=4))
    res = batches.finalize(bid, TAX, bank=[], levels=levels)
    assert res["needs_review_total"] == 1 and res["accepted"] == 0
