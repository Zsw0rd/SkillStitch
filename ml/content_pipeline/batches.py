"""Batch lifecycle on disk. Every step is resumable; finalize() is idempotent.

ml/data/generated/batches/<batch_id>/{config.json, drafts.jsonl, blind_packet.jsonl,
blind_solutions.jsonl, reviews.jsonl, results.json}; approved items accumulate in
ml/data/generated/approved.jsonl (append-only, one row per (id, version)).
"""
from __future__ import annotations

import json
import os
import re
import secrets
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from . import dedupe, quality, schema, verify

DATA_ROOT = Path(__file__).resolve().parents[1] / "data/generated"
LIMITATION = ("Single model family available: blind solving used an isolated agent context of a different "
              "model tier, not an independent provider (DECISIONS D12).")
VERDICTS = {"approve", "revise", "reject"}


def load_bank() -> list[dict]:
    from ml.career_catalogue import load_learning_content
    return load_learning_content()[1]


def _dir(batch_id: str) -> Path:
    if not re.fullmatch(r"[a-z0-9_]+(?:-[a-z0-9_]+)*", batch_id):
        raise ValueError("invalid batch id")
    path = DATA_ROOT / "batches" / batch_id
    if not path.is_dir():
        raise FileNotFoundError(f"unknown batch {batch_id}")
    return path


def _read_jsonl(path: Path) -> tuple[list[dict], int]:
    rows, bad = [], 0
    if path.exists():
        for line in path.read_text(encoding="utf8").splitlines():
            if not line.strip():
                continue
            try:
                row = json.loads(line)
            except ValueError:
                bad += 1
                continue
            if isinstance(row, dict):
                rows.append(row)
            else:
                bad += 1
    return rows, bad


def _write_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf8", newline="\n")
    os.replace(tmp, path)


def _write_jsonl(path: Path, rows: list[dict]) -> None:
    _write_atomic(path, "".join(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n" for r in rows))


def _read_input(path) -> tuple[list[dict], int]:
    text = Path(path).read_text(encoding="utf8").strip()
    if text.startswith("["):
        data = json.loads(text)
        return [r for r in data if isinstance(r, dict)], sum(1 for r in data if not isinstance(r, dict))
    tmp_rows, bad = [], 0
    for line in text.splitlines():
        if line.strip():
            try:
                row = json.loads(line)
                if isinstance(row, dict):
                    tmp_rows.append(row)
                else:
                    bad += 1
            except ValueError:
                bad += 1
    return tmp_rows, bad


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def create_batch(topic: str, objectives: list[str], n: int, generator_label: str) -> str:
    if not re.fullmatch(r"[a-z0-9_]+(?:-[a-z0-9_]+)*", topic):
        raise ValueError("topic must be a lowercase slug")
    batch_id = f"{topic}-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}-{secrets.token_hex(2)}"
    config = {"batch_id": batch_id, "topic": topic, "objectives": list(objectives), "n": int(n),
              "generator_label": generator_label, "model_tier": "unspecified", "created_at": _now()}
    _write_atomic(DATA_ROOT / "batches" / batch_id / "config.json", json.dumps(config, indent=2) + "\n")
    return batch_id


def _config(batch_id: str) -> dict:
    return json.loads((_dir(batch_id) / "config.json").read_text(encoding="utf8"))


def ingest_drafts(batch_id: str, path) -> dict:
    """Add generator drafts (JSONL or JSON array). Ids are derived from content when absent.
    Existing ids are never overwritten; duplicates in the input are skipped."""
    d = _dir(batch_id)
    topic = _config(batch_id)["topic"]
    existing, _ = _read_jsonl(d / "drafts.jsonl")
    seen = {r["id"] for r in existing}
    incoming, bad = _read_input(path)
    added = skipped = 0
    for row in incoming:
        row = dict(row)
        opts, prompt = row.get("options"), row.get("prompt")
        if "id" not in row and isinstance(opts, list) and isinstance(prompt, str) and all(isinstance(o, str) for o in opts):
            row["id"] = schema.make_item_id(row.get("topic", topic), prompt, opts)
        row.setdefault("version", 1)
        rid = row.get("id")
        if not isinstance(rid, str) or rid in seen:
            skipped += 1
            continue
        seen.add(rid)
        existing.append(row)
        added += 1
    _write_jsonl(d / "drafts.jsonl", existing)
    return {"added": added, "skipped": skipped, "unparseable": bad}


def blind_solve_packet(batch_id: str) -> Path:
    """Only id, prompt, code, options: never the key, explanation or feedback."""
    d = _dir(batch_id)
    drafts, _ = _read_jsonl(d / "drafts.jsonl")
    rows = []
    for r in drafts:
        if isinstance(r.get("options"), list) and isinstance(r.get("prompt"), str):
            rows.append({"id": r["id"], "prompt": r["prompt"], "code": r.get("code"), "options": r["options"]})
    _write_jsonl(d / "blind_packet.jsonl", rows)
    return d / "blind_packet.jsonl"


def _ingest_keyed(batch_id: str, path, filename: str, keyfields: tuple, check) -> dict:
    d = _dir(batch_id)
    existing, _ = _read_jsonl(d / filename)
    seen = {tuple(r.get(k) for k in keyfields) for r in existing}
    incoming, bad = _read_input(path)
    added = skipped = invalid = 0
    for row in incoming:
        if not check(row):
            invalid += 1
            continue
        key = tuple(row.get(k) for k in keyfields)
        if key in seen:
            skipped += 1
            continue
        seen.add(key)
        existing.append(row)
        added += 1
    _write_jsonl(d / filename, existing)
    return {"added": added, "skipped": skipped, "invalid": invalid + bad}


def ingest_blind_solutions(batch_id: str, path) -> dict:
    def ok(r):
        return (isinstance(r.get("id"), str) and isinstance(r.get("answer_index"), int)
                and not isinstance(r["answer_index"], bool) and r["answer_index"] >= 0
                and isinstance(r.get("confidence"), (int, float)) and 0 <= r["confidence"] <= 1
                and isinstance(r.get("solver"), str) and r["solver"].strip() and set(r) <= {"id", "answer_index", "confidence", "solver"})
    return _ingest_keyed(batch_id, path, "blind_solutions.jsonl", ("id", "solver"), ok)


def ingest_reviews(batch_id: str, path) -> dict:
    def ok(r):
        return (isinstance(r.get("id"), str) and r.get("verdict") in VERDICTS
                and isinstance(r.get("flags", []), list) and isinstance(r.get("reviewer"), str) and r["reviewer"].strip())
    return _ingest_keyed(batch_id, path, "reviews.jsonl", ("id", "reviewer"), ok)


# ---- finalize -----------------------------------------------------------------------------------

def _approved_rows() -> list[dict]:
    return _read_jsonl(DATA_ROOT / "approved.jsonl")[0]


def finalize(batch_id: str, taxonomy_index: dict | None = None, bank: list[dict] | None = None,
             levels: dict | None = None) -> dict:
    d = _dir(batch_id)
    config = _config(batch_id)
    drafts, _ = _read_jsonl(d / "drafts.jsonl")
    solutions, _ = _read_jsonl(d / "blind_solutions.jsonl")
    reviews, _ = _read_jsonl(d / "reviews.jsonl")
    taxonomy_index = schema.build_taxonomy_index() if taxonomy_index is None else taxonomy_index
    bank = load_bank() if bank is None else bank
    levels = schema.objective_levels() if levels is None else levels
    approved = _approved_rows()
    approved_keys = {(r["id"], r["version"]) for r in approved}
    index = dedupe.DedupeIndex().add_many(bank).add_many(approved)
    sol_by, rev_by = {}, {}
    for s in solutions:
        sol_by.setdefault(s["id"], []).append(s)
    for r in reviews:
        rev_by.setdefault(r["id"], []).append(r)

    outcomes, new_approved = [], []
    dup_stats = Counter()
    valid_for_stats = []
    for item in drafts:
        oid = item.get("id")
        out = {"id": oid, "status": None, "reasons": [], "provenance": None}
        outcomes.append(out)
        item_ver = item.get("version", 1)
        if (oid, item_ver) in approved_keys:
            out.update(status="approved", provenance=next(r["provenance"] for r in approved if r["id"] == oid and r["version"] == item_ver),
                       reasons=["already_approved"])
            valid_for_stats.append(item)
            continue
        errors = schema.validate_item(item, taxonomy_index)
        hard = schema.hard_errors(errors)
        if hard or item.get("topic") != config["topic"]:
            out.update(status="rejected", reasons=["schema"] + hard + ([] if item.get("topic") == config["topic"] else ["topic_mismatch"]))
            continue
        soft = ["taxonomy_missing"] if "taxonomy_missing" in errors else []
        valid_for_stats.append(item)
        flags = quality.item_flags(item) + schema.level_flags(item, levels)
        dup = index.check(item)
        if dup["exact"]:
            dup_stats["exact"] += 1
            out.update(status="rejected", reasons=["duplicate_exact:" + dup["exact"]])
            continue
        if dup["near"]:
            dup_stats["near"] += 1
            out.update(status="rejected", reasons=["duplicate_near:%s:%s" % dup["near"][0]])
            continue
        if dup["family"]:
            dup_stats["family_candidate"] += 1
            flags.append("same_family_candidate:" + dup["family"][0][0])
        index.add(item)
        hard_q = [f for f in flags if f in quality.HARD_FLAGS]
        if hard_q:
            out.update(status="rejected", reasons=["quality:" + f for f in hard_q])
            continue
        det = verify.verify_item(item)
        if det is not None and not det["passed"]:
            out.update(status="rejected", reasons=["deterministic_failed:" + det["kind"]])
            continue
        reasons = list(soft) + ["quality:" + f for f in flags if not f.startswith("same_family")]
        sols = [s for s in sol_by.get(oid, []) if s["answer_index"] < len(item["options"])]
        blind = None
        if not sols:
            reasons.append("blind_solution_missing")
        else:
            agrees = all(s["answer_index"] == item["correct_index"] for s in sols)
            blind = {"agent": ",".join(sorted({s["solver"] for s in sols})), "answer_index": sols[0]["answer_index"], "agrees": agrees}
            if not agrees:
                reasons.append("blind_disagree")
        revs = rev_by.get(oid, [])
        review = None
        if not revs:
            reasons.append("review_missing")
        else:
            verdicts = {r["verdict"] for r in revs}
            rflags = sorted({str(f) for r in revs for f in r.get("flags", [])})
            review = {"agent": ",".join(sorted({r["reviewer"] for r in revs})),
                      "verdict": "reject" if "reject" in verdicts else "revise" if "revise" in verdicts else "approve", "flags": rflags}
            if review["verdict"] == "reject":
                out.update(status="rejected", reasons=["review_reject"])
                continue
            if review["verdict"] == "revise":
                reasons.append("review_revise")
            elif rflags:
                reasons.append("review_flags")
        if reasons:
            out.update(status="needs_review", reasons=reasons)
            continue
        provenance = "machine_verified" if det is not None else "machine_reviewed_provisional"
        final = dict(item)
        final.update({
            "version": item_ver,
            "family_id": item.get("family_id") or (dup["family"][0][2] or dup["family"][0][0] if dup["family"] else "fam-" + oid[-16:]),
            "generation": {"batch_id": batch_id, "agent": config["generator_label"], "model_tier": config.get("model_tier", "unspecified"),
                           "created_at": config["created_at"]},
            "verification": {"blind_solve": blind, "deterministic": det, "review": review, "limitation": LIMITATION},
            "status": "approved", "provenance": provenance, "eligible": True,
            "quality_flags": sorted(f for f in flags),
        })
        new_approved.append(final)
        approved_keys.add((oid, item_ver))
        out.update(status="approved", provenance=provenance)
    if new_approved:
        path = DATA_ROOT / "approved.jsonl"
        _write_jsonl(path, approved + new_approved)
    results = _summarise(batch_id, outcomes, drafts, valid_for_stats, dup_stats, new_approved, approved)
    _write_atomic(d / "results.json", json.dumps(results, indent=2, ensure_ascii=False, sort_keys=True) + "\n")
    return results


def _summarise(batch_id, outcomes, drafts, valid, dup_stats, new_approved, prior):
    by_id = {o["id"]: o for o in outcomes}
    rejected, review = Counter(), Counter()
    for o in outcomes:
        key = o["reasons"][0].split(":")[0] if o["reasons"] else ""
        if o["status"] == "rejected":
            rejected[key] += 1
        elif o["status"] == "needs_review":
            for r in o["reasons"]:
                review[r.split(":")[0] + (":" + r.split(":")[1] if r.startswith("quality:") else "")] += 1
    accepted_ids = {o["id"] for o in outcomes if o["status"] == "approved"}
    accepted_items = [i for i in drafts if i.get("id") in accepted_ids]
    return {
        "batch_id": batch_id,
        "total_drafts": len(drafts),
        "accepted": len(accepted_ids),
        "newly_appended": len(new_approved),
        "rejected": dict(sorted(rejected.items())),
        "rejected_total": sum(rejected.values()),
        "needs_review": dict(sorted(review.items())),
        "needs_review_total": sum(1 for o in outcomes if o["status"] == "needs_review"),
        "difficulty_distribution": dict(sorted(Counter(str(i.get("difficulty")) for i in accepted_items).items())),
        "duplicate_stats": dict(dup_stats),
        "correct_index_distribution": dict(sorted(Counter(str(i["correct_index"]) for i in valid).items())),
        "batch_flags": quality.batch_flags(valid),
        "items": outcomes,
    }


def check_drafts(path, topic: str | None = None, taxonomy_index: dict | None = None, levels: dict | None = None) -> dict:
    """Generator self-check: the schema, quality and deterministic gates that finalize applies,
    without touching any batch. Content-derived ids are filled in exactly as ingest-drafts does."""
    taxonomy_index = schema.build_taxonomy_index() if taxonomy_index is None else taxonomy_index
    levels = schema.objective_levels() if levels is None else levels
    rows, bad = _read_input(path)
    items, problems = [], []
    for n, row in enumerate(rows, 1):
        row = dict(row)
        t = row.get("topic", topic)
        opts, prompt = row.get("options"), row.get("prompt")
        if "id" not in row and isinstance(t, str) and isinstance(opts, list) and isinstance(prompt, str) and all(isinstance(o, str) for o in opts):
            row["id"] = schema.make_item_id(t, prompt, opts)
        errors = schema.validate_item(row, taxonomy_index)
        issues = list(errors)
        if not schema.hard_errors(errors):
            issues += ["quality:" + f for f in quality.item_flags(row) + schema.level_flags(row, levels)]
            det = verify.verify_item(row)
            if det is not None and not det["passed"]:
                issues.append(f"deterministic_failed:{det['kind']}: got {det['output']!r}")
            items.append(row)
        if issues:
            problems.append({"line": n, "id": row.get("id"), "issues": issues})
    return {"rows": len(rows), "unparseable": bad, "ok": len(rows) - len(problems), "problems": problems,
            "batch_flags": quality.batch_flags(items),
            "correct_index_distribution": dict(sorted(Counter(i["correct_index"] for i in items).items()))}


def report() -> dict:
    rows = _approved_rows()
    return {"total": len(rows),
            "by_topic": dict(sorted(Counter(r["topic"] for r in rows).items())),
            "by_difficulty": dict(sorted(Counter(str(r["difficulty"]) for r in rows).items())),
            "by_provenance": dict(sorted(Counter(r["provenance"] for r in rows).items()))}
