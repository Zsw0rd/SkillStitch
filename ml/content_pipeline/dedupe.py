"""Exact and near-duplicate detection against the existing bank and approved items."""
from __future__ import annotations

import hashlib
import re

from .schema import normalize_text, tokens

DUPLICATE = 0.7
FAMILY = 0.5


def exact_hash(prompt: str, options) -> str:
    basis = normalize_text(prompt) + "\n" + "\n".join(sorted(normalize_text(o) for o in options))
    return hashlib.sha1(basis.encode("utf8")).hexdigest()


def shingles(text: str, size: int = 3) -> frozenset:
    toks = tokens(text)
    if len(toks) <= size:
        return frozenset([" ".join(toks)])
    return frozenset(" ".join(toks[i:i + size]) for i in range(len(toks) - size + 1))


def jaccard(a: frozenset, b: frozenset) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


_FIXTURE = re.compile(r"^\s*(create|insert|drop|begin|commit)\b", re.IGNORECASE)


def _text(entry: dict) -> str:
    """Prompt + code, minus shared fixture DDL/DML. Items that reuse one fixture
    table must not look like duplicates because of the setup they share."""
    code = str(entry.get("code", "") or "")
    if _FIXTURE.search(code):
        code = " ".join(stmt for stmt in code.split(";") if stmt.strip() and not _FIXTURE.match(stmt))
    return str(entry.get("prompt", "")) + " " + code + " " + " | ".join(map(str, entry.get("options", []) or []))


class DedupeIndex:
    def __init__(self):
        self.exact: dict[str, str] = {}
        self.entries: list[tuple[str, frozenset, str | None]] = []

    def add(self, entry: dict) -> None:
        eid = str(entry.get("id"))
        self.exact.setdefault(exact_hash(entry["prompt"], entry["options"]), eid)
        self.entries.append((eid, shingles(_text(entry)), entry.get("family_id")))

    def add_many(self, entries) -> "DedupeIndex":
        for e in entries:
            if isinstance(e, dict) and e.get("prompt") and isinstance(e.get("options"), list):
                self.add(e)
        return self

    def check(self, item: dict) -> dict:
        """{'exact': id|None, 'near': [(id, score)], 'family': [(id, score, family_id)]}"""
        out = {"exact": self.exact.get(exact_hash(item["prompt"], item["options"])), "near": [], "family": []}
        mine = shingles(_text(item))
        for eid, sh, fam in self.entries:
            score = jaccard(mine, sh)
            if score >= DUPLICATE:
                out["near"].append((eid, round(score, 3)))
            elif score >= FAMILY:
                out["family"].append((eid, round(score, 3), fam))
        out["near"].sort(key=lambda r: -r[1])
        out["family"].sort(key=lambda r: -r[1])
        return out


def embedding_near(items: list[dict], existing_texts: list[str], encoder, threshold: float = 0.92) -> list[tuple[int, int, float]]:
    """Optional hook. `encoder(list[str]) -> array-like (n, d)`; vectors are L2-normalised here.
    Returns (item_index, existing_index, cosine) for pairs >= threshold. Not used by default."""
    import numpy as np
    a = np.asarray(encoder([_text(i) for i in items]), dtype=float)
    b = np.asarray(encoder(list(existing_texts)), dtype=float)
    a /= np.linalg.norm(a, axis=1, keepdims=True) + 1e-12
    b /= np.linalg.norm(b, axis=1, keepdims=True) + 1e-12
    sims = a @ b.T
    return [(int(i), int(j), float(sims[i, j])) for i, j in zip(*np.where(sims >= threshold))]
