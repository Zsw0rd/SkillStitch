# Learning Engine V2: agent sign-off (2026-12-10/11)

The owner asked for one agent review pass to stand in for the human reviews in
RELEASE_CHECKLIST.md, with sign-off where the review supports it. This file
records what that pass found and decided. Agent sign-off is recorded as
`machine_reviewed`. It is **not** `human_reviewed`, and no file claims otherwise.
A human review can still replace any decision here.

| Area | Decision |
|---|---|
| Taxonomy (55 topics, 401 subskills, 1,181 objectives) | Signed off for beta as `machine_reviewed`, after fixes |
| Question-to-objective map (3,711 bank rows) | Embedding map **not signed off** (D18). Re-mapped by model labels; 1,590 rows served (237 reviewed + 1,353 labels at confidence ≥ 0.8) (D20) |
| Generated items | Each approved item passed an independent reviewer and blind solver. Results below |

## 1. Taxonomy

The reviewer read every topic file against the calibration anchors in
`ml/data/generated/PROMPTS.md`. Verdicts: 26 ok, 29 minor, 0 major. No topic was
blocked and no widespread factual errors were found. The recommendation was to
sign off for beta after a short fix pass.

### Fixes applied (ids unchanged)

- **Correctness:** `seo.structured-data.choose` no longer uses FAQ rich results
  as an example (Google restricted them in 2023). The lean-waste description
  says "seven or eight wastes".
- **Levels:** SQL indexes and transactions, API caching, architecture
  consistency, container orchestration purpose, TLS basics, Python
  lambdas/closures, events contingency, and accounting depreciation and COGS
  were narrowed to [3,4]. Trace-sorts became [2,3], Python recursion [2,4], ML
  classification metrics [2,3] and product scoring [2,3].
- **Cognitive tags:** churn and scope creep were retagged to apply, and six
  objectives to understand.
- **Prerequisite inversions (3):** brand.identity now depends on
  brand.fundamentals, ml-operations.monitoring on lifecycle, and ux.prototyping
  on ux-foundations.
- **Wording:** ten single-scenario statements were generalised (review items
  #30–35 and others). `accounting.inventory` was renamed "Receivables and
  Inventory".
- **Structure:** 29 subskill level ranges were recomputed as the union of their
  objectives' ranges.
- `python -m ml.taxonomy validate` passes. `lib/generated/taxonomy-index.json`
  was regenerated.

### Deferred (would change ids or need new content)

- Moving objectives: #25 `hospitality.safety-access.food-costs`, #26
  `inventory.flow-fifo.classify-wip`, #27
  `learning-design.feedback.prior-knowledge`, #29 renaming
  `data-science...evaluate-deploy` to `deploy-interface`, and #36 splitting
  `machine-learning.data-prep.splits`. Question mappings and stored learner
  evidence reference these ids. Move them with an id-alias migration, not an
  edit.
- About 14 remaining verb/tag mismatches (low severity).
- **CAD scope note:** the topic covers 2D drafting and constraints. It does not
  cover solid modelling, assemblies or export formats. Topic files have strict
  keys, so the note is recorded here. Add `cad.solid-modelling` after beta.
- **Coverage gaps (18, none blocking):** electronics AC, quality Cp/Cpk and FMEA,
  projects agile and cost, ux research methods, networking IPv6/wireless/VLANs,
  security phishing and SDLC, SQL CASE/UNION/functions, algorithms
  heaps/greedy/shortest paths, React `useReducer` and React 19, research ethics,
  supply-chain logistics, financial-analysis valuation, hospitality F&B,
  spreadsheets validation and dynamic arrays, linux find/sed/awk/cron,
  ml-operations shadow tests, visualization grammar-of-graphics scope.
- `question-map.json` was not rebuilt after the wording changes. That does not
  matter while D18 holds.

## 2. Question-to-objective map

Sample: 260 rows, 220 from the 1,600 low-margin rows plus a control group of 40
unflagged rows. Each row was judged against the taxonomy by what the question
tests.

| Group | n | Correct | Acceptable | Wrong |
|---|---:|---:|---:|---:|
| Low margin (flagged) | 220 | 25% | 12% | 63% |
| Control (unflagged) | 40 | 62% | 10% | 28% |
| All | 260 | 31% | 12% | 58% |

Most errors are in the right topic but the wrong subskill. Short definitional
stems get matched almost at random. 23 questions have no fitting objective at
all. The margin flag under-detects errors: 28% of unflagged rows were wrong. A
wrong mapping credits evidence to, and schedules review for, the wrong skill, so
filtering on the flag is not enough.

**What ships (D18):** `ml/service.py` serves objective and subskill ids only
from `ml/data/taxonomy/question-map-reviewed.json`. That file holds the 260
reviewed rows with corrections applied: 237 with an objective and 23 set to
`null`. Every other bank question is skill-level evidence only. Generated items
carry their authored objectives. `ML_QUESTION_MAP_UNREVIEWED=1` restores the raw
map, for offline evaluation only. Tested in `ml/tests/test_question_map_gate.py`.
The admin coverage page states that subskill placement is an estimate and shows
how many bank questions carry a served objective.

### Re-map (2026-12-11, D20)

Embedding variants were tried first and evaluated on the 260 reviewed rows. They
included fresh question text with the answer, objective text with the subskill
description, and query-versus-passage prefixes. The best reached 45% top-1
accuracy and about 90% at its most confident 10%, which is not usable.

Model labelling was then piloted blind on the same 260 rows. The labeller saw
only the question and its topic's taxonomy, never the current map or the review.

| Labeller | Mapped | Agreement with review | At confidence ≥ 0.8 | "No fit" rows found (23) |
|---|---:|---:|---:|---:|
| Sonnet | 216 | 89% (subskill 93%) | 99% of 113 | 23 |
| Haiku | 201 | 88% (subskill 94%) | 99% of 80 | 23 |

Haiku used more tokens than Sonnet, so Sonnet labelled the rest of the bank.
That was 3,451 questions in 13 topic groups, about 1M subagent tokens in total.

- **Labelled:** 3,451.
- **No fit:** 1,268 (37%). These are mostly lesson-specific material that the
  taxonomy does not cover: library APIs, course-specific projects, cloud
  services and trivia.
- **Served at confidence ≥ 0.8:** 1,353.
- **Spot-check:** 50 random served labels, read by the orchestrating agent. 49
  were correct. The miss was an "all of the above" question that should be "no
  fit".

The result is in `ml/data/taxonomy/question-map-labelled.json`, written by
`python -m ml.taxonomy_map merge-labels`. The merge validates ids, topic
membership and confidence. `ml/service.py` serves the reviewed rows first, where
a reviewed `null` blocks any label, then labels at confidence ≥ 0.8. Every other
question stays skill-level evidence. Of 3,711 bank questions, 1,590 now carry a
served objective.

**Still open:**
- The 1,268 "no fit" questions show where the taxonomy and the bank disagree.
  Add objectives for content worth teaching, or retire questions.
- Six bank questions flagged `bad_question` should be rewritten or retired.
- The pilot agreement is with another agent's review, not with a human. A human
  spot-check of about 50 served labels would settle it.
- `question-map.json`, the embedding map, is kept only for offline comparison
  and the admin page's placement estimate.

## 3. Generated items

Every generated item went through an isolated generator, a blind solver that
saw no key, an independent reviewer, deterministic verification and the
difficulty-range gate (D19). Only items that cleared all of them are
`approved`. The reviewer pass is the agent review for content. No wrong keys
were found in any batch. The main defects were inflated difficulty, strawman
distractors and the key being the longest option.

### Wave 1 (seven topics, generated 2026-12-10)

| Topic | Drafted | Approved first pass | Approved after one revision | Still needs review |
|---|---:|---:|---:|---:|
| financial-analysis | 30 | 12 | 16 of 18 | 2 |
| security | 27 | 10 | 16 of 17 | 1 |
| accessibility | 27 | 6 | 20 of 21 | 1 |
| linux | 30 | 15 | 13 of 15 | 2 |
| seo | 22 | 8 | 11 of 14 | 3 |
| events | 20 | 3 | 16 of 17 | 1 |
| brand | 26 | 4 | 14 of 22 | 8 |
| **Total** | **182** | **58 (32%)** | **106 of 124** | **18** |

Pilot revisions: python needed two rounds (7 of 13, then 6 of 6). SQL also
needed two rounds (14 of 16, then 1 of 2).

A third round on the 19 leftover items approved 13. The 6 still in
`needs_review` stay offline with their review comments: 3 brand, 2
financial-analysis, 1 seo.

### Bank state after this pass

- 253 approved generated items: python 41, sql 36, linux 30,
  financial-analysis 28, security 27, accessibility 27, brand 23, seo 21,
  events 20.
- Levels: L1 6, L2 26, L3 118, L4 92, L5 11.
- Provenance: 91 `machine_verified` (executable or numerical check) and 162
  `machine_reviewed_provisional` (scenario and judgement items).
- All 8 previously empty subskills now have approved items.
- `serving.json` and `serving-vectors.npz` were re-exported with 253 rows. They
  are still served only with `ML_GENERATED_QUESTIONS=1`.

### Verdict

**Signed off for beta serving behind the flag.** Approval rests on agreement
between three independent agent checks per item. In the second round the blind
solver matched 131 of 132 keys, and the one mismatch was held back. Two caveats
remain:

1. The 162 provisional items are judgement calls. A specialist human should
   spot-check a sample of brand, events and financial recommendations before
   they count toward the 8–10k beta target. Brand had the weakest pass rate.
2. Difficulty was the most common defect. Reviewers moved most claimed L4–5
   items down a level, which is why L5 holds only 11 items. Calibrate against
   real learner responses (LE-C8) before trusting the labels for adaptive
   selection.

The 6 items left after round 3 stay offline. Their review comments are in
each batch's `reviews.jsonl`.
