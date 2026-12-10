"""Deterministic quality heuristics. Return flag strings; no network, no models."""
from __future__ import annotations

import re
from itertools import combinations

from .schema import normalize_text, tokens

# Flags that reject outright; every other flag forces needs_review.
HARD_FLAGS = {"option_overlap", "prompt_too_short", "prompt_too_long"}

_NEG = re.compile(r"\b(not|except|never|incorrect|false|least)\b", re.I)
_REASON = re.compile(r"\b(because|since|therefore|so that|due to|which means|this means|as a result|hence|thus|"
                     r"in order to|reason|returns?|raises?|evaluates?|prints?|yields?|produces?)\b", re.I)


def item_flags(item: dict) -> list[str]:
    flags: list[str] = []
    options = item["options"]
    ci = item["correct_index"]
    lengths = [len(o) for o in options]
    others = [n for i, n in enumerate(lengths) if i != ci]
    if others and lengths[ci] > max(others) * 1.3 and lengths[ci] - max(others) >= 8:
        flags.append("answer_length_bias")
    if any(re.search(r"\b(all|none) of the (above|these)\b", o, re.I) for o in options):
        flags.append("all_none_of_above")
    prompt = item["prompt"]
    neg = _NEG.search(prompt)
    if neg and not re.search(r"\b(NOT|EXCEPT|NEVER|INCORRECT|FALSE|LEAST)\b", prompt):
        flags.append("negative_wording_unemphasised")
    norm = [normalize_text(o) for o in options]
    for a, b in combinations(range(len(options)), 2):
        if norm[a] == norm[b]:
            flags.append("option_overlap"); break
        ta, tb = set(tokens(options[a])), set(tokens(options[b]))
        if len(ta) >= 4 and len(tb) >= 4 and len(ta & tb) / len(ta | tb) > 0.8:
            flags.append("option_overlap"); break
    if len(prompt.strip()) < 15:
        flags.append("prompt_too_short")
    if len(prompt) > 1200:
        flags.append("prompt_too_long")
    if not _REASON.search(item["explanation"]) and len(item["explanation"].strip()) < 60:
        flags.append("explanation_no_reason")
    return flags


def batch_flags(items: list[dict]) -> list[str]:
    """Correct-index position skew across a batch (>45% in one slot, batch >= 20)."""
    if len(items) < 20:
        return []
    counts: dict[int, int] = {}
    for it in items:
        counts[it["correct_index"]] = counts.get(it["correct_index"], 0) + 1
    return [f"correct_index_skew:{pos}={n}/{len(items)}" for pos, n in sorted(counts.items()) if n / len(items) > 0.45]
