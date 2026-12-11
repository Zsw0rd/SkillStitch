import json

from ml import service


def write(root, name, rows):
    path = root / "data/taxonomy"
    path.mkdir(parents=True, exist_ok=True)
    (path / name).write_text(json.dumps({"rows": rows}), encoding="utf8")


def test_only_reviewed_rows_with_an_objective_are_served(tmp_path):
    write(tmp_path, "question-map.json", {"q1": {"subskill_id": "a.b", "objective_id": "a.b.wrong"}, "q2": {"subskill_id": "a.c", "objective_id": "a.c.x"}})
    write(tmp_path, "question-map-reviewed.json", {
        "q1": {"verdict": "wrong", "subskill_id": "a.d", "objective_id": "a.d.right", "was_objective_id": "a.b.wrong"},
        "q3": {"verdict": "wrong", "subskill_id": None, "objective_id": None},
    })
    served = service._load_question_map(tmp_path, env={})
    assert served == {"q1": {"subskill_id": "a.d", "objective_id": "a.d.right"}}  # q2 unreviewed, q3 no fit


def test_unreviewed_map_only_with_explicit_override(tmp_path):
    write(tmp_path, "question-map.json", {"q2": {"subskill_id": "a.c", "objective_id": "a.c.x"}})
    assert service._load_question_map(tmp_path, env={}) == {}
    assert service._load_question_map(tmp_path, env={"ML_QUESTION_MAP_UNREVIEWED": "1"}) == {"q2": {"subskill_id": "a.c", "objective_id": "a.c.x"}}


def test_shipped_reviewed_map_uses_taxonomy_objectives():
    from ml.content_pipeline import schema
    levels = schema.objective_levels()
    served = service._load_question_map()
    assert served and all(row["objective_id"] in levels for row in served.values())
