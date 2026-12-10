# Generated question pipeline (offline)

Provider-independent and resumable. No network or paid APIs. Policy: DECISIONS D12; item shape: DATA_CONTRACTS section 3.

## Workflow
1. `python -m ml.content_pipeline create --topic python --objectives python.functions.arguments -n 20 --generator <label>` prints a batch id.
2. Generator agent writes drafts (JSONL) -> `ingest-drafts <batch> <file>`. Ids are derived from content.
3. `blind-packet <batch>` writes `batches/<batch>/blind_packet.jsonl` (id, prompt, code, options only).
4. Solver agent writes rows `{id, answer_index, confidence, solver}` -> `ingest-blind <batch> <file>`.
5. Reviewer agent writes rows `{id, verdict: approve|revise|reject, flags: [], reviewer}` -> `ingest-reviews <batch> <file>`.
6. `finalize <batch>` (rerun any time; idempotent) writes `results.json` and appends approved items to `approved.jsonl`.
7. `report` prints approved counts by topic, difficulty and provenance.

## Rules
- Generators never see blind solutions; solvers never see keys, explanations or feedback (use only the blind packet).
- Reviewers see the full item. Reviewers and solvers must be separate contexts from the generator.
- Approved rows are append-only; a changed item needs a higher `version`.

## Statuses and provenance
draft -> validated -> blind_solved -> reviewed -> approved | rejected | needs_review.
- `machine_verified`: deterministic check (python code_output, sql, numerical) passed AND blind solve agreed AND review approved.
- `machine_reviewed_provisional`: no deterministic check applies; blind solve agreed AND review approved.
- Anything else is rejected or needs_review (missing taxonomy, quality flags, solver disagreement, missing solve/review).
Deterministic checks are not an OS sandbox; they run generated code only, never learner code.
