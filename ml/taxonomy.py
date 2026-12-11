"""Skill -> subskill -> learning objective taxonomy (Learning Engine V2).

Usage:
    python -m ml.taxonomy validate            # all files, exit 1 on any error
    python -m ml.taxonomy validate python sql # selected topics
    python -m ml.taxonomy stats

Contract: docs/learning-engine-v2/DATA_CONTRACTS.md section 1.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
TAXONOMY_DIR = ROOT / "data/taxonomy/skills"
VERSION = "2026.12-taxonomy-1"
SLUG = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
COGNITIVE = {"remember", "understand", "apply", "analyze", "evaluate", "create"}
ASSESSABLE = {"mcq", "code_output", "debugging", "numerical", "scenario", "practical"}
# machine_reviewed: drafted by a model, then reviewed and signed off for beta by an independent
# agent pass (docs/learning-engine-v2/SIGNOFF.md). Not a substitute for human_reviewed.
STATUS = {"machine_drafted", "machine_reviewed", "human_reviewed"}


def catalogue_topics() -> set[str]:
    catalogue = json.loads((ROOT / "data/careers/catalogue.json").read_text(encoding="utf8"))
    return set(catalogue["topics"])


def _levels(value, where, errors, outer=None):
    if not (isinstance(value, list) and len(value) == 2 and all(isinstance(v, int) and 1 <= v <= 5 for v in value) and value[0] <= value[1]):
        errors.append(f"{where}: levels must be [min,max] within 1-5")
        return
    if outer and isinstance(outer, list) and len(outer) == 2 and not (outer[0] <= value[0] and value[1] <= outer[1]):
        errors.append(f"{where}: objective levels {value} outside subskill levels {outer}")


def _https(url):
    parsed = urlsplit(url) if isinstance(url, str) else None
    return bool(parsed and parsed.scheme == "https" and parsed.hostname and not parsed.username and not parsed.password)


def validate_document(doc, topic: str, topics: set[str]) -> list[str]:
    errors: list[str] = []
    where = f"{topic}.json"
    if not isinstance(doc, dict):
        return [f"{where}: not an object"]
    expected = {"version", "topic", "status", "sources", "subskills"}
    if set(doc) != expected:
        errors.append(f"{where}: keys must be exactly {sorted(expected)}")
    if doc.get("version") != VERSION:
        errors.append(f"{where}: version must be {VERSION}")
    if doc.get("topic") != topic or topic not in topics:
        errors.append(f"{where}: topic must match file name and catalogue")
    if doc.get("status") not in STATUS:
        errors.append(f"{where}: status must be one of {sorted(STATUS)}")
    sources = doc.get("sources")
    if not isinstance(sources, list) or not sources or any(not isinstance(s, dict) or set(s) != {"title", "url"} or not _https(s.get("url")) or not str(s.get("title", "")).strip() for s in sources):
        errors.append(f"{where}: sources must be a non-empty list of {{title, https url}}")
    subskills = doc.get("subskills")
    if not isinstance(subskills, list) or not 4 <= len(subskills) <= 12:
        errors.append(f"{where}: 4-12 subskills required")
        return errors
    for sub in subskills:
        sid = sub.get("id") if isinstance(sub, dict) else None
        here = f"{where}:{sid}"
        if not isinstance(sub, dict) or set(sub) != {"id", "name", "description", "levels", "prerequisites", "objectives"}:
            errors.append(f"{here}: subskill keys must be id,name,description,levels,prerequisites,objectives")
            continue
        if not isinstance(sid, str) or not sid.startswith(topic + ".") or not SLUG.match(sid[len(topic) + 1:]):
            errors.append(f"{here}: id must be '<topic>.<slug>'")
        for key, limit in (("name", 80), ("description", 300)):
            if not isinstance(sub[key], str) or not sub[key].strip() or len(sub[key]) > limit:
                errors.append(f"{here}: {key} required, <= {limit} chars")
        _levels(sub["levels"], here, errors)
        if not isinstance(sub["prerequisites"], list) or any(not isinstance(p, str) for p in sub["prerequisites"]):
            errors.append(f"{here}: prerequisites must be a list of subskill ids")
        objectives = sub["objectives"]
        if not isinstance(objectives, list) or not 2 <= len(objectives) <= 5:
            errors.append(f"{here}: 2-5 objectives required")
            continue
        for obj in objectives:
            oid = obj.get("id") if isinstance(obj, dict) else None
            ohere = f"{here}:{oid}"
            if not isinstance(obj, dict) or set(obj) != {"id", "statement", "cognitive", "levels", "assessable_by"}:
                errors.append(f"{ohere}: objective keys must be id,statement,cognitive,levels,assessable_by")
                continue
            if not isinstance(oid, str) or not isinstance(sid, str) or not oid.startswith(sid + ".") or not SLUG.match(oid[len(sid) + 1:]):
                errors.append(f"{ohere}: id must be '<subskill id>.<slug>'")
            statement = obj["statement"]
            if not isinstance(statement, str) or not 12 <= len(statement) <= 200 or not statement[:1].isupper():
                errors.append(f"{ohere}: statement must be 12-200 chars and start with a capitalised verb")
            if obj["cognitive"] not in COGNITIVE:
                errors.append(f"{ohere}: cognitive must be one of {sorted(COGNITIVE)}")
            _levels(obj["levels"], ohere, errors, sub["levels"])
            if not isinstance(obj["assessable_by"], list) or not obj["assessable_by"] or any(a not in ASSESSABLE for a in obj["assessable_by"]):
                errors.append(f"{ohere}: assessable_by must be a non-empty subset of {sorted(ASSESSABLE)}")
    return errors


def load_all(selected: list[str] | None = None) -> dict[str, dict]:
    docs = {}
    for path in sorted(TAXONOMY_DIR.glob("*.json")):
        if selected and path.stem not in selected:
            continue
        docs[path.stem] = json.loads(path.read_text(encoding="utf8"))
    return docs


def validate_all(docs: dict[str, dict], topics: set[str] | None = None, *, full_graph: dict[str, dict] | None = None) -> list[str]:
    topics = topics or catalogue_topics()
    errors: list[str] = []
    for topic, doc in docs.items():
        errors.extend(validate_document(doc, topic, topics))
    graph_docs = full_graph if full_graph is not None else docs
    ids: dict[str, str] = {}
    edges: dict[str, list[str]] = {}
    for topic, doc in graph_docs.items():
        for sub in doc.get("subskills", []) if isinstance(doc, dict) else []:
            if not isinstance(sub, dict):
                continue
            for item in [sub, *[o for o in sub.get("objectives", []) if isinstance(o, dict)]]:
                if item.get("id") in ids:
                    errors.append(f"duplicate id {item.get('id')} in {topic} and {ids[item['id']]}")
                ids[item.get("id")] = topic
            edges[sub.get("id")] = list(sub.get("prerequisites", [])) if isinstance(sub.get("prerequisites"), list) else []
    subskill_ids = set(edges)
    for sid, prereqs in edges.items():
        for p in prereqs:
            if p == sid:
                errors.append(f"{sid}: cannot require itself")
            elif p not in subskill_ids:
                # Cross-topic references to topics not drafted yet are reported, not silently accepted.
                errors.append(f"{sid}: unknown prerequisite {p}")
    # Cycle detection (iterative DFS).
    state: dict[str, int] = {}
    for start in edges:
        if state.get(start):
            continue
        stack = [(start, iter(edges[start]))]
        state[start] = 1
        while stack:
            node, children = stack[-1]
            child = next(children, None)
            if child is None:
                state[node] = 2
                stack.pop()
            elif child in edges:
                if state.get(child) == 1:
                    errors.append(f"prerequisite cycle through {child}")
                elif not state.get(child):
                    state[child] = 1
                    stack.append((child, iter(edges[child])))
    return errors


def stats(docs: dict[str, dict]) -> dict:
    subskills = sum(len(d.get("subskills", [])) for d in docs.values())
    objectives = sum(len(s.get("objectives", [])) for d in docs.values() for s in d.get("subskills", []))
    return {"topics": len(docs), "subskills": subskills, "objectives": objectives}


def main(argv: list[str]) -> int:
    if not argv or argv[0] not in {"validate", "stats"}:
        print(__doc__)
        return 2
    selected = argv[1:] or None
    full = load_all()
    docs = {k: v for k, v in full.items() if not selected or k in selected}
    if argv[0] == "stats":
        print(json.dumps(stats(docs)))
        return 0
    errors = validate_all(docs, full_graph=full)
    if selected:
        prefixes = tuple(f"{t}." for t in selected)
        errors = [e for e in errors if any(t in e for t in selected) or e.startswith(prefixes)]
    for error in errors:
        print(error)
    print(json.dumps({"ok": not errors, "errors": len(errors), **stats(docs)}))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
