"""Serving bridge for approved generated questions (DECISIONS D12).

`export_serving` converts approved+eligible items into bank rows plus encoder
vectors; `load_serving` verifies a content hash before anything is appended to
the live bank. The engine only calls this behind ML_GENERATED_QUESTIONS=1.

Prompt rendering: the learner UI renders `prompt` as plain text (no markdown),
so code is appended as newline-preserved plain text after a blank line, with no
fences. The raw snippet is also kept in `code`. The prompt container needs
`white-space: pre-wrap` to show the line breaks.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent
GENERATED_DIR = ROOT / "data/generated"
SERVING_JSON = "serving.json"
SERVING_VECTORS = "serving-vectors.npz"
log = logging.getLogger("ml.generated_serving")


def enabled(env=None) -> bool:
    return (env if env is not None else os.environ).get("ML_GENERATED_QUESTIONS", "").strip() == "1"


def serving_prompt(item: dict) -> str:
    code = item.get("code")
    return f"{item['prompt'].rstrip()}\n\n{code.strip(chr(10)).rstrip()}" if isinstance(code, str) and code.strip() else item["prompt"]


def to_bank_row(item: dict) -> dict:
    row = {
        "id": item["id"], "prompt": serving_prompt(item), "options": list(item["options"]),
        "correct_index": item["correct_index"], "explanation": item["explanation"],
        "option_feedback": list(item["option_feedback"]), "topics": [item["topic"]],
        "difficulty": item["difficulty"], "source_url": item["sources"][0]["url"], "source": "generated",
        "family_id": item.get("family_id") or item["id"], "version": item.get("version", 1),
        "taxonomy_objective_id": item["objective_id"], "subskill_id": item["subskill_id"],
        "generation_status": item["provenance"],
    }
    if isinstance(item.get("code"), str) and item["code"].strip():
        row["code"] = item["code"]
    return row


def eligible_rows(approved_path: Path) -> list[dict]:
    rows, seen = [], set()
    for line in Path(approved_path).read_text(encoding="utf8").splitlines():
        if not line.strip():
            continue
        item = json.loads(line)
        if item.get("status") != "approved" or item.get("eligible") is not True or not item.get("provenance"):
            continue
        if item["id"] in seen:
            continue
        seen.add(item["id"])
        rows.append(to_bank_row(item))
    return rows


def content_hash(rows: list[dict], vectors: np.ndarray) -> str:
    digest = hashlib.sha256()
    digest.update(json.dumps(rows, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf8"))
    digest.update(np.ascontiguousarray(vectors, dtype=np.float32).tobytes())
    return digest.hexdigest()


def write_serving(rows: list[dict], vectors: np.ndarray, directory: Path) -> str:
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    vectors = np.ascontiguousarray(vectors, dtype=np.float32)
    digest = content_hash(rows, vectors)
    np.savez_compressed(directory / SERVING_VECTORS, vectors=vectors)
    (directory / SERVING_JSON).write_text(json.dumps({"version": 1, "count": len(rows), "content_hash": digest, "rows": rows}, ensure_ascii=False, indent=1) + "\n", encoding="utf8")
    return digest


def export_serving(encoder, approved_path: Path | None = None, directory: Path | None = None) -> dict:
    directory = Path(directory) if directory else GENERATED_DIR
    rows = eligible_rows(approved_path or directory / "approved.jsonl")
    # Same input as the shipped bank vectors: the served prompt, normalized, no query prefix.
    vectors = encoder.encode([r["prompt"] for r in rows], normalize_embeddings=True, show_progress_bar=False) if rows else np.empty((0, 768), dtype=np.float32)
    digest = write_serving(rows, np.asarray(vectors, dtype=np.float32), directory)
    by_topic: dict[str, int] = {}
    for row in rows:
        by_topic[row["topics"][0]] = by_topic.get(row["topics"][0], 0) + 1
    return {"exported": len(rows), "by_topic": by_topic, "content_hash": digest, "dimensions": int(vectors.shape[1]) if len(rows) else 0}


def load_serving(directory: Path | None = None, dimensions: int | None = None, known_ids=()):
    """(rows, vectors) when files verify, else None (logged). Never raises."""
    directory = Path(directory) if directory else GENERATED_DIR
    try:
        doc = json.loads((directory / SERVING_JSON).read_text(encoding="utf8"))
        rows = doc["rows"]
        with np.load(directory / SERVING_VECTORS, allow_pickle=False) as cached:
            vectors = np.asarray(cached["vectors"], dtype=np.float32)
        if not isinstance(rows, list) or vectors.ndim != 2 or len(rows) != vectors.shape[0] or doc.get("count") != len(rows):
            raise ValueError("row/vector count mismatch")
        if content_hash(rows, vectors) != doc.get("content_hash"):
            raise ValueError("content hash mismatch")
        if dimensions is not None and len(rows) and vectors.shape[1] != dimensions:
            raise ValueError("vector dimension mismatch")
        ids = [r["id"] for r in rows]
        if len(set(ids)) != len(ids) or set(ids) & set(known_ids):
            raise ValueError("duplicate question ids")
        for r in rows:
            if not (isinstance(r["options"], list) and 0 <= r["correct_index"] < len(r["options"]) and r["topics"] and 1 <= r["difficulty"] <= 5):
                raise ValueError("malformed row")
    except (OSError, ValueError, KeyError, TypeError) as exc:
        log.warning("generated_questions_skipped: %s", exc)
        return None
    return rows, vectors


def append_to_engine(engine, directory: Path | None = None, env=None) -> int:
    """Append verified rows/vectors to engine.questions/question_vectors. Returns rows added."""
    if not enabled(env):
        return 0
    dims = int(engine.question_vectors.shape[1]) if len(getattr(engine, "question_vectors", [])) else None
    loaded = load_serving(directory, dims, {q["id"] for q in engine.questions})
    if not loaded or not loaded[0]:
        return 0
    rows, vectors = loaded
    engine.questions = [*engine.questions, *rows]
    engine.question_vectors = np.concatenate([engine.question_vectors, vectors])
    log.info("generated_questions_loaded: %d", len(rows))
    return len(rows)
