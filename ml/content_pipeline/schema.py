"""Generated-item schema (DATA_CONTRACTS.md section 3). Plain validation, no deps."""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

TYPES = {"mcq", "code_output", "debugging", "numerical", "scenario"}
COGNITIVE = {"remember", "understand", "apply", "analyze", "evaluate", "create"}
STATUSES = {"draft", "validated", "blind_solved", "reviewed", "approved", "rejected", "needs_review"}
PROVENANCE = {"human_reviewed", "machine_verified", "machine_reviewed_provisional"}
ID_RE = re.compile(r"^gen-([a-z0-9_]+(?:-[a-z0-9_]+)*)-([0-9a-f]{16})$")

REQUIRED = {"topic", "subskill_id", "objective_id", "type", "difficulty", "prompt", "options",
            "correct_index", "explanation", "option_feedback", "sources"}
OPTIONAL = {"id", "version", "family_id", "cognitive", "code", "estimated_seconds", "tech_versions",
            "generation", "verification", "status", "provenance", "eligible", "quality_flags",
            # inputs for deterministic verification
            "language", "fixture_sql", "query", "check_expression"}
ALLOWED = REQUIRED | OPTIONAL
# Not errors for the structure, but must stop auto-approval.
SOFT = {"taxonomy_missing"}

TAXONOMY_DIR = Path(__file__).resolve().parents[1] / "data/taxonomy/skills"


def normalize_text(text) -> str:
    return re.sub(r"\s+", " ", str(text).strip().lower())


def tokens(text) -> list[str]:
    return re.findall(r"\w+", str(text).lower())


def make_item_id(topic: str, prompt: str, options) -> str:
    basis = normalize_text(prompt) + "\n" + "\n".join(normalize_text(o) for o in options)
    return f"gen-{topic}-{hashlib.sha1(basis.encode('utf8')).hexdigest()[:16]}"


def build_taxonomy_index(taxonomy_dir: Path | None = None) -> dict[str, dict[str, set[str]]]:
    """{topic: {subskill_id: {objective_id, ...}}}. Missing/unreadable files are skipped."""
    index: dict[str, dict[str, set[str]]] = {}
    directory = Path(taxonomy_dir) if taxonomy_dir else TAXONOMY_DIR
    if not directory.is_dir():
        return index
    for path in sorted(directory.glob("*.json")):
        try:
            doc = json.loads(path.read_text(encoding="utf8"))
            index[path.stem] = {s["id"]: {o["id"] for o in s["objectives"]} for s in doc["subskills"]}
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return index


def _https(url) -> bool:
    try:
        parsed = urlsplit(url) if isinstance(url, str) else None
    except ValueError:
        return False
    return bool(parsed and parsed.scheme == "https" and parsed.hostname)


def validate_item(item, taxonomy_index: dict | None) -> list[str]:
    """Return a list of problems; empty means valid. 'taxonomy_missing' is a soft flag."""
    if not isinstance(item, dict):
        return ["item must be an object"]
    errors: list[str] = []
    missing = REQUIRED - set(item)
    extra = set(item) - ALLOWED
    if missing:
        errors.append(f"missing keys: {sorted(missing)}")
    if extra:
        errors.append(f"unknown keys: {sorted(extra)}")
    topic = item.get("topic")
    if not isinstance(topic, str) or not re.fullmatch(r"[a-z0-9_]+(?:-[a-z0-9_]+)*", topic):
        errors.append("topic must be a lowercase slug")
        topic = None
    options = item.get("options")
    opts_ok = (isinstance(options, list) and 2 <= len(options) <= 5
               and all(isinstance(o, str) and o.strip() for o in options)
               and len({normalize_text(o) for o in options}) == len(options))
    if not opts_ok:
        errors.append("options must be 2-5 unique non-empty strings")
    prompt = item.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        errors.append("prompt must be a non-empty string")
    if "id" in item:
        match = ID_RE.match(item["id"]) if isinstance(item["id"], str) else None
        if not match:
            errors.append("id must match gen-<topic>-<16 hex>")
        elif topic and match.group(1) != topic:
            errors.append("id topic does not match topic")
        elif topic and opts_ok and isinstance(prompt, str) and item["id"] != make_item_id(topic, prompt, options):
            errors.append("id does not match content hash")
    ci = item.get("correct_index")
    if not isinstance(ci, int) or isinstance(ci, bool) or (opts_ok and not 0 <= ci < len(options)) or ci < 0:
        errors.append("correct_index must be an in-range integer")
    fb = item.get("option_feedback")
    if not (isinstance(fb, list) and all(isinstance(f, str) and f.strip() for f in fb)) or (opts_ok and len(fb) != len(options)):
        errors.append("option_feedback must be one non-empty string per option")
    d = item.get("difficulty")
    if not isinstance(d, int) or isinstance(d, bool) or not 1 <= d <= 5:
        errors.append("difficulty must be an integer 1-5")
    if item.get("type") not in TYPES:
        errors.append(f"type must be one of {sorted(TYPES)}")
    if not isinstance(item.get("explanation"), str) or not item["explanation"].strip():
        errors.append("explanation must be a non-empty string")
    sources = item.get("sources")
    if (not isinstance(sources, list) or not sources
            or any(not isinstance(s, dict) or set(s) != {"title", "url"} or not _https(s.get("url"))
                   or not str(s.get("title", "")).strip() for s in sources)):
        errors.append("sources must be a non-empty list of {title, https url}")
    if "version" in item and (not isinstance(item["version"], int) or isinstance(item["version"], bool) or item["version"] < 1):
        errors.append("version must be a positive integer")
    if "cognitive" in item and item["cognitive"] not in COGNITIVE:
        errors.append(f"cognitive must be one of {sorted(COGNITIVE)}")
    if "code" in item and not isinstance(item["code"], str):
        errors.append("code must be a string")
    if "status" in item and item["status"] not in STATUSES:
        errors.append("invalid status")
    if "provenance" in item and item["provenance"] not in PROVENANCE:
        errors.append("invalid provenance")
    if "estimated_seconds" in item and (not isinstance(item["estimated_seconds"], int) or not 5 <= item["estimated_seconds"] <= 900):
        errors.append("estimated_seconds must be an integer 5-900")
    # taxonomy
    sub, obj = item.get("subskill_id"), item.get("objective_id")
    if topic:
        tax = (taxonomy_index or {}).get(topic)
        if not tax:
            errors.append("taxonomy_missing")
        else:
            if sub not in tax:
                errors.append(f"subskill_id {sub!r} not in taxonomy for {topic}")
            elif obj not in tax[sub]:
                errors.append(f"objective_id {obj!r} not under subskill {sub!r}")
    return errors


def objective_levels(taxonomy_dir: Path | None = None) -> dict[str, tuple[int, int]]:
    """{objective_id: (min_level, max_level)} from the taxonomy files."""
    out: dict[str, tuple[int, int]] = {}
    directory = Path(taxonomy_dir) if taxonomy_dir else TAXONOMY_DIR
    for path in sorted(directory.glob("*.json")) if directory.is_dir() else []:
        try:
            doc = json.loads(path.read_text(encoding="utf8"))
            for s in doc["subskills"]:
                for o in s["objectives"]:
                    lo, hi = o["levels"]
                    out[o["id"]] = (int(lo), int(hi))
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return out


def level_flags(item: dict, levels: dict[str, tuple[int, int]]) -> list[str]:
    """A difficulty outside the objective's taxonomy range forces needs_review (pilot finding)."""
    rng = levels.get(item.get("objective_id"))
    d = item.get("difficulty")
    return ["difficulty_outside_objective_levels"] if rng and isinstance(d, int) and not rng[0] <= d <= rng[1] else []


def hard_errors(errors: list[str]) -> list[str]:
    return [e for e in errors if e not in SOFT]
