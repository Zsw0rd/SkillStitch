# Content generation

The operator guide is `ml/data/generated/README.md`. This file records method,
pilot results and how to scale.

## Roles (one item passes through three isolated contexts)
| Stage | Who | Sees keys? | Executes code? |
|---|---|---|---|
| Generate | sonnet subagent (medium tier) | writes them | yes: must run every snippet/query before keying |
| Blind solve | haiku subagent (lower tier, different context) | **no** (blind_packet only) | **no**: reasons by hand |
| Review | sonnet subagent (separate context) | yes | yes, may re-run |
| Deterministic verify | `ml/content_pipeline/verify.py` | yes | Python (AST allowlist, `-I -S`, 5 s, scrubbed env), SQLite (authorizer: read-only) |
| Finalize | `python -m ml.content_pipeline finalize` | n/a | applies all gates; idempotent |

Only one model family is available, so "independent" means isolated contexts on
different tiers plus deterministic execution. Every approved item records this
limitation in `verification.limitation`.

## Pilot (2026-12-10): Python and SQL at levels 3–5
| Batch | Drafts | Approved | Needs revision | Rejected | Blind agreement |
|---|---:|---:|---:|---:|---:|
| python-20261210063942-3725 | 41 | 28 | 13 | 0 | 41/41 |
| sql-20261210063943-90f2 | 36 | 20 | 16 | 0 | 36/36 |
| **Total** | 77 | **48** (46 machine_verified, 2 provisional) | 29 | 0 | 77/77 |

Approved by level: L3 13 · L4 27 · L5 8. Before the pilot, the whole Python and
SQL bank held 2 items at L4–5.

Findings:
- **No wrong keys.** The reviewer re-executed all 65 code items; all matched.
- **Difficulty inflation is the main defect.** Generators overrate items by
  about one level, so 18 items were sent back with `difficulty_mismatch`. The
  next generation prompt must include calibration anchors (reviewer examples:
  a tuple `+=` gotcha is L4 not L5; a 2×3 join fan-out is L3–4).
- **Scenario/design MCQs had weak distractors** (two strawmen per item). Prefer
  code_output, debugging and fixture-based SQL, which also verify deterministically.
- **Blind agreement was 100%.** That supports correctness but shows the blind
  stage discriminates little on executable items. Its value is higher for
  scenario items, which are exactly where we have fewer deterministic checks.
- **Pipeline fixes made during the pilot:**
  - Shared SQL fixture DDL caused 15 false near-duplicates. `dedupe._text`
    now ignores CREATE/INSERT setup.
  - The blind-solution confidence must be numeric (0–1).
- **The verifier's AST allowlist forbids `nonlocal`, `global` and dunder
  attributes**, so those Python concepts are currently untestable by execution.

## Scaling to the beta target (8–10k approved)
Coverage gaps to target first (from `python -m ml.taxonomy_map coverage`):
- Levels 4–5 for all 55 topics. Only 12 such items existed.
- 8 subskills with zero questions: accessibility.foundations, brand.measurement,
  events.debrief, financial-analysis.leverage,
  financial-analysis.recommendation, linux.filesystem,
  security.cia-fundamentals, seo.links-authority.
- Topics with no executable verification (business, design, operations) need
  scenario items, which get only `machine_reviewed_provisional`.
  Specialist human review is recommended before counting them toward the beta.

Recommended loop per topic: create a batch of 40–60 → generate → blind
packet → blind solve and review in parallel → finalize → revise
`needs_review` items in a new version. Observed pilot cost was about 470k
subagent tokens for 77 drafts, including generation (~250k), review (~130k)
and blind solve (~90k). That makes roughly 10k tokens per approved item, so
10k items cost on the order of 100M tokens. Use haiku generators for L1–2 items
and benchmark them before committing to scale.

## Serving status
Approved items live in `ml/data/generated/approved.jsonl` and are **not served
yet**. Serving needs embedding vectors for each item and loading behind
`ML_GENERATED_QUESTIONS=1` (task LE-C9).
