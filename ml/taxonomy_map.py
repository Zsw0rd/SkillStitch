"""Map existing bank questions to taxonomy subskills/objectives (LE-B4).

    python -m ml.taxonomy_map build      # writes ml/data/taxonomy/question-map.json
    python -m ml.taxonomy_map coverage   # per-subskill question counts and gaps
    python -m ml.taxonomy_map merge-labels <labels.jsonl>...   # writes question-map-labelled.json

Method: the serving retriever (ONNX, already shipped) embeds every objective as a
query ("<subskill name>: <statement>") and every question uses its existing
catalogue vector. Each question maps to the nearest objective within its primary
topic. ``margin`` is the gap to the best objective in a *different* subskill;
rows with margin < 0.03 or similarity < 0.35 are flagged for human review. The
map is metadata only: question ids, answer keys and vectors never change.
"""
from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

from ml.career_catalogue import load_learning_content
from ml.taxonomy import load_all, validate_all

ROOT = Path(__file__).resolve().parent
CLOUD = ROOT / "artifacts/cloud"
MAP_PATH = ROOT / "data/taxonomy/question-map.json"
LABELLED_PATH = ROOT / "data/taxonomy/question-map-labelled.json"
MIN_MARGIN = 0.03
MIN_SIMILARITY = 0.35


def question_vectors(questions) -> np.ndarray:
    """Reuse the shipped vectors, in the same order the service concatenates them."""
    with np.load(CLOUD / "catalogue.npz", allow_pickle=False) as base, np.load(ROOT / "data/careers/vectors.npz", allow_pickle=False) as ext:
        vectors = np.concatenate([base["questions"], ext["questions"]])
    if len(vectors) != len(questions):
        raise RuntimeError(f"Vector count {len(vectors)} != question count {len(questions)}; rebuild the index first.")
    return vectors


def objective_rows(docs):
    rows = []
    for topic, doc in sorted(docs.items()):
        for sub in doc["subskills"]:
            for obj in sub["objectives"]:
                rows.append({"topic": topic, "subskill_id": sub["id"], "objective_id": obj["id"], "text": f"{sub['name']}: {obj['statement']}"})
    return rows


def assign(question_vecs, questions, objectives, objective_vecs):
    by_topic = defaultdict(list)
    for index, row in enumerate(objectives):
        by_topic[row["topic"]].append(index)
    result = {}
    for qi, question in enumerate(questions):
        topic = next((t for t in question["topics"] if t in by_topic), None)
        if topic is None:
            continue
        candidates = by_topic[topic]
        sims = objective_vecs[candidates] @ question_vecs[qi]
        order = np.argsort(-sims, kind="stable")
        best = objectives[candidates[int(order[0])]]
        best_sim = float(sims[int(order[0])])
        other = next((float(sims[int(i)]) for i in order[1:] if objectives[candidates[int(i)]]["subskill_id"] != best["subskill_id"]), best_sim - 1)
        margin = best_sim - other
        result[question["id"]] = {
            "subskill_id": best["subskill_id"], "objective_id": best["objective_id"],
            "similarity": round(best_sim, 4), "margin": round(margin, 4),
            "review": margin < MIN_MARGIN or best_sim < MIN_SIMILARITY,
        }
    return result


def build(encoder=None) -> dict:
    docs = load_all()
    errors = validate_all(docs)
    if errors:
        raise RuntimeError(f"Taxonomy invalid ({len(errors)} errors); run python -m ml.taxonomy validate")
    _, questions = load_learning_content()
    objectives = objective_rows(docs)
    metrics = json.loads((CLOUD / "metrics.json").read_text(encoding="utf8"))
    if encoder is None:
        from ml.onnx_encoder import OnnxEncoder
        encoder = OnnxEncoder(CLOUD)
    prefix = metrics.get("query_prefix", "")
    objective_vecs = np.asarray(encoder.encode([prefix + row["text"] for row in objectives], batch_size=16, normalize_embeddings=True))
    rows = assign(question_vectors(questions), questions, objectives, objective_vecs)
    payload = {"version": "2026.12-question-map-1", "method": "embedding-nearest-objective", "model": metrics.get("model"),
               "thresholds": {"min_margin": MIN_MARGIN, "min_similarity": MIN_SIMILARITY}, "rows": rows}
    MAP_PATH.write_text(json.dumps(payload, indent=1, sort_keys=True) + "\n", encoding="utf8")
    return payload


def coverage() -> dict:
    docs = load_all()
    payload = json.loads(MAP_PATH.read_text(encoding="utf8"))
    _, questions = load_learning_content()
    levels = {q["id"]: q["difficulty"] for q in questions}
    per_sub = defaultdict(Counter)
    for qid, row in payload["rows"].items():
        per_sub[row["subskill_id"]][levels.get(qid, 0)] += 1
    report = {}
    for topic, doc in sorted(docs.items()):
        subs = {}
        for sub in doc["subskills"]:
            counts = per_sub.get(sub["id"], Counter())
            subs[sub["id"]] = {"total": sum(counts.values()), "by_level": {str(level): counts.get(level, 0) for level in range(1, 6)}, "levels": sub["levels"]}
        report[topic] = subs
    flagged = sum(1 for row in payload["rows"].values() if row["review"])
    empty = [sid for subs in report.values() for sid, value in subs.items() if value["total"] == 0]
    return {"mapped": len(payload["rows"]), "flagged_for_review": flagged, "empty_subskills": empty, "topics": report}


def merge_labels(paths, labeller: str, path: Path = LABELLED_PATH) -> dict:
    """Validate blind model labels ({id, objective_id|null, confidence}) and write the labelled map.

    A label is kept only if the question exists and the objective belongs to the question's own
    topic. ml/service.py serves labels at confidence >= 0.8 below the reviewed rows (DECISIONS D20).
    """
    docs = load_all()
    _, questions = load_learning_content()
    topic_of = {}
    for question in questions:
        topics = question["topics"] if isinstance(question["topics"], list) else []
        topic_of[question["id"]] = next((t for t in topics if t in docs), None)
    objective_topic = {obj["id"]: (topic, sub["id"]) for topic, doc in docs.items() for sub in doc["subskills"] for obj in sub["objectives"]}
    rows, problems = {}, Counter()
    for label_path in paths:
        for line in Path(label_path).read_text(encoding="utf8").splitlines():
            if not line.strip():
                continue
            label = json.loads(line)
            qid, objective = label.get("id"), label.get("objective_id")
            if qid not in topic_of:
                problems["unknown_question"] += 1
                continue
            if qid in rows:
                problems["duplicate"] += 1
                continue
            if objective is not None and objective_topic.get(objective, (None,))[0] != topic_of[qid]:
                problems["objective_outside_topic"] += 1
                continue
            try:
                confidence = round(min(1.0, max(0.0, float(label.get("confidence", 0)))), 2)
            except (TypeError, ValueError):
                problems["bad_confidence"] += 1
                continue
            rows[qid] = {"objective_id": objective, "subskill_id": objective_topic[objective][1] if objective else None, "confidence": confidence}
    payload = {"version": "2026.12-question-map-labelled-1", "method": "blind per-question model labels against the topic taxonomy; objective_id null = no fitting objective",
               "labeller": labeller, "serve_min_confidence": 0.8, "rows": dict(sorted(rows.items()))}
    path.write_text(json.dumps(payload, indent=1, sort_keys=True) + "\n", encoding="utf8")
    served = sum(1 for row in rows.values() if row["objective_id"] and row["confidence"] >= 0.8)
    return {"labelled": len(rows), "null": sum(1 for row in rows.values() if not row["objective_id"]), "served": served, "problems": dict(problems)}


if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "build":
        out = build()
        flagged = sum(1 for row in out["rows"].values() if row["review"])
        print(json.dumps({"mapped": len(out["rows"]), "flagged_for_review": flagged}))
    elif command == "coverage":
        report = coverage()
        print(json.dumps({k: v for k, v in report.items() if k != "topics"}, indent=1))
    elif command == "merge-labels" and len(sys.argv) > 2:
        print(json.dumps(merge_labels(sys.argv[2:], labeller="claude-sonnet-subagent:LE-map-1")))
    else:
        print(__doc__)
        sys.exit(2)
