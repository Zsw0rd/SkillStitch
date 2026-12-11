# Agent briefs for the generated-question pipeline

These are the briefs given to each isolated agent. The workflow is in `README.md`;
the method and pilot findings are in `docs/learning-engine-v2/CONTENT_GENERATION.md`.
Every brief is self-contained: generators, blind solvers and reviewers never share
context.

## Difficulty calibration anchors (all roles)

The pilot's main defect was difficulty inflation, by about one level. Use this
scale, and when an item sits between two levels, choose the lower one.

| Level | Meaning | Anchors from the pilot (reviewed) |
|---|---|---|
| 1 | Recall one fact or definition. | What a status code means; what `ls -l` lists. |
| 2 | Apply one rule in a direct, textbook setting. | Fix a query by moving an aggregate filter from WHERE to HAVING. |
| 3 | Apply one concept with one twist, or trace a short program with one non-obvious step. | A single-slice off-by-one fix; counting distinct pairs; a plain NOT EXISTS trace; a straight filter, group and average; an outer join's ON vs WHERE without an aggregate; recalling a basic index trade-off. |
| 4 | One non-obvious insight or well-known gotcha, or two concepts combined on small data. | `return` in `finally` swallowing an exception; the tuple `+=` gotcha; a mutable-default gotcha; three-valued logic over six rows; a 2×3 join fan-out; RANK top-N with ties; a correlated-count subquery; a two-hop self-join; choosing an expression index. |
| 5 | At least two interacting concepts that must be traced together, or a judgement between genuinely plausible options where the right answer depends on constraints stated in the prompt. | An outer join plus aggregate where ON/WHERE placement and COUNT(col)/COUNT(*) interact; a trade-off where two options are each correct under different constraints and the prompt's constraint decides. |

Rule of thumb: **if the trick can be named in one short phrase, the item is L4 at most.**
Memorising a table of facts (operator precedence across five expressions, isolation
level names) is trivia, not difficulty: at most L3 and flagged `trivia`.

## Item rules (generator and reviser)

- Output one JSON object per line (JSONL). Required fields: `topic`, `subskill_id`,
  `objective_id`, `type` (mcq | code_output | debugging | numerical | scenario),
  `difficulty` (1–5), `cognitive` (remember | understand | apply | analyze | evaluate |
  create), `prompt`, `options` (4, unique), `correct_index`, `explanation`,
  `option_feedback` (one per option), `sources` ([{title, url}], https only),
  `family_id`, `estimated_seconds` (5–900), `version` (1). Do not set `id` on new items.
- `subskill_id` and `objective_id` must exist in `ml/data/taxonomy/skills/<topic>.json`,
  and `difficulty` must lie within that objective's `levels` range.
- **Prefer types the pipeline can verify by execution:**
  - Python `code_output`: put the program in `code`; the keyed option must equal its
    stdout exactly (allowed imports: math, itertools, functools, collections, string,
    re, json, statistics, fractions, decimal, operator, dataclasses, typing, heapq,
    bisect; no `nonlocal`, `global`, I/O or dunder attributes other than `__init__`,
    `__name__`, `__repr__`, `__str__`).
  - SQL: set `fixture_sql` (CREATE + INSERT) and `query` (one SELECT); the keyed option
    must equal the rows rendered as `v1, v2; v1, v2` with `NULL` for nulls (SQLite).
    Also show the fixture and query to the learner in `code`.
  - Numerical: set `check_expression`, an arithmetic expression (numbers, + - * / ** ( ),
    sqrt, abs, round, min, max, log) whose value equals the keyed option. The keyed
    option may contain `,`, `%` or `$`, which are stripped before comparison; anything
    else (units, "x", words) makes the check fail. The comparison is near-exact, so wrap
    the expression in `round(..., 2)` (or the precision shown) to match a rounded option.
- **Run every snippet, query or calculation before keying it**, then run
  `.venv-ml/Scripts/python.exe -m ml.content_pipeline check-drafts <file>` from the
  repo root and fix every problem it reports. Exit code 0 means clean.
- **Distractors:** each wrong option must be what a learner with a specific, named
  misconception would choose; say which misconception in its `option_feedback`.
  No strawmen, no joke options, no "all/none of the above".
- **No cues:** the correct option must not be the longest (keep it within 1.3× of the
  longest distractor), and must not repeat the prompt's wording more than the others.
  Spread `correct_index` evenly across positions over the file.
- **Scenario items** (topics without executable checks): put the constraints in the
  prompt (team size, budget, deadline, audience, regulation) so that exactly one option
  is best *because of* a stated constraint. Every option must be something a junior
  practitioner might plausibly do. If two options are defensible, rewrite.
- `explanation` says why the key is right and names the deciding fact or constraint.
- `sources`: official or primary references you are confident exist (vendor docs, W3C,
  NIST, OWASP, Google Search Central, IFRS/FASB summaries, the Python or SQLite docs).
  One precise source is better than two loose ones. Never invent URLs.
- `family_id`: a short slug shared by items that test the same idea in the same way.
- Write in plain international English. No real people, companies' private data or
  copyrighted passages.

## Generator brief

> You are generating assessment items for the SkillStitch question bank, topic
> `<topic>`. Read `ml/data/taxonomy/skills/<topic>.json` and
> `ml/data/generated/PROMPTS.md` (difficulty anchors and item rules) first.
> Targets: <targets>. Write the items to `<output path>` as JSONL, run
> `check-drafts` until it is clean, and reply with the file path, the item count by
> level and type, and any objective you could not cover well.

## Reviser brief (needs_review items)

> You are revising items that reviewers sent back. For each item, read its review flags
> and comment, then produce a corrected item following PROMPTS.md. If you change only
> metadata (difficulty, objective, cognitive, sources, feedback, explanation) and keep
> `prompt` and `options` byte-identical, keep the original `id` and set `version` to 2.
> If you change `prompt` or `options`, omit `id` (the pipeline derives a new one), keep
> the original `family_id` and set `version` to 1. Do not just relabel when the flag is
> `weak_distractors`, `multiple_valid` or `length_cue`: rewrite the options.

## Blind solver brief

> You are solving assessment items without the answer key. Read `<blind packet path>`
> (JSONL: id, prompt, code, options). Do **not** open any other file in
> `ml/data/generated/` and do not run code: reason by hand. For each item write
> `{"id", "answer_index", "confidence" (0–1), "solver": "<label>"}` as JSONL to
> `<output path>`. Reply with the path and the number of items you were unsure about.

## Reviewer brief

> You are reviewing generated assessment items, topic `<topic>`. Read
> `ml/data/generated/PROMPTS.md`, then every item in `<drafts path>`. For each item,
> check: the key is correct (re-run code, SQL or arithmetic yourself); exactly one option
> is defensibly best; distractors map to real misconceptions; no length or wording cue;
> the difficulty matches the anchors; the objective is the one actually tested; the
> explanation and feedback are accurate; the sources exist and are relevant.
> Write `{"id", "verdict": "approve"|"revise"|"reject", "flags": [...], "comment",
> "reviewer": "<label>"}` as JSONL to `<output path>`. Flags: difficulty_mismatch,
> objective_mismatch, weak_distractors, length_cue, multiple_valid, wrong_key,
> explanation_error, source_suspect, trivia, unclear. Approve only items with no flags.
> Reply with counts by verdict and flag.
