# Handoff: Learning Intelligence Engine V2

**Date:** 2026-12-11 · **Branch:** `learning-engine-v2` (local, committed, not pushed) · **Base:** `main` @ `5316552`

Nothing is deployed. The V2 migration **is applied to production Supabase** (2026-12-11, additive, verified), and every new
runtime path is behind an env flag that defaults to off. With the flags off, request
payloads and DB calls match pre-V2 behaviour, except for the always-on changes listed under "Risks and caveats".

## Start here
0. `docs/learning-engine-v2/SIGNOFF.md`: what the agent review signed off and what it did not (2026-12-11).
1. `docs/learning-engine-v2/README.md`: audit findings and architecture.
2. `docs/learning-engine-v2/DECISIONS.md`: binding decisions D1–D20. Do not re-litigate them without adding a new entry.
3. `docs/learning-engine-v2/TASK_REGISTRY.md`: done and next tasks (ordered list at the bottom).
4. `docs/learning-engine-v2/RELEASE_CHECKLIST.md`: flag rollout order and rollback.
5. Also: `DATA_CONTRACTS.md`, `ADAPTIVE.md`, `CONTENT_GENERATION.md`, `QUALITY_REPORT.md`, `TEST_RESULTS.md` (same folder).

## State at handoff
| Area | Status | Key files |
|---|---|---|
| Pure engine (mastery, adaptive, repetition, daily, plan, flags) | done | `lib/learningEngine/*` |
| Taxonomy (55 topics, 401 subskills, 1,181 objectives) | signed off as `machine_reviewed` (agent, not human; SIGNOFF.md) | `ml/data/taxonomy/skills/*.json`, `ml/taxonomy.py` |
| Question → objective map (3,711 rows) | embedding map failed (D18); re-mapped by model labels, 1,590 served (D20) | `ml/data/taxonomy/question-map.json`, `question-map-reviewed.json`, `question-map-labelled.json`, `ml/taxonomy_map.py` |
| ML selection (exclusions, per-skill difficulty, slots, `/assessment/pool`, generated serving) | done | `ml/service.py`, `ml/generated_serving.py` |
| DB migration (exposures, review schedule, reports, adaptive sessions, commit v2) | written, tested in PGlite only | `supabase/migrations/20261210120000_learning_engine_v2.sql`, `supabase/tests/learning_engine_v2.sql` |
| Exposure tracking and evidence commits | done, flag-gated | `lib/learningEvidence.ts`, `lib/cloudSubmissions.ts`, `lib/assessments.ts` |
| Daily blueprint | done, flag-gated | `lib/dailyBlueprint.ts`, `app/api/ai/generate-questions/route.ts` |
| Adaptive skill checks | done, flag-gated | `lib/adaptiveSession.ts`, `app/api/assessments/adaptive/*`, `app/(learner)/skill-check/[skillId]/` |
| Canonical plan (roadmap, dashboard, Sage) | done, **not** flag-gated | `lib/learningPlan.ts`, `lib/gapLogic.ts` |
| Mastery profile API and UI, question reports | done, flag-gated | `lib/learningProfile.ts`, `components/learning/*`, `app/api/learning/profile`, `app/api/questions/report` |
| Admin content-quality page | done | `app/admin/content-quality/`, `lib/contentQuality.ts` |
| Offline content pipeline | done; 253 approved items, agent-signed-off for flagged serving | `ml/content_pipeline/*`, `ml/data/generated/PROMPTS.md`, `docs/learning-engine-v2/SIGNOFF.md` |
| Pilot content (Python and SQL, L3–5) | 48 approved, 29 need revision | `ml/data/generated/approved.jsonl`, `batches/*` |

## Verified in this session
- `npx tsc --noEmit -p .`: 0 errors
- `npm test`: 426/426 passed
- `npx next lint`: clean
- `npx next build`: success
- `.venv-ml/Scripts/python.exe -m pytest ml/tests -m "not offline_training"`: 255 passed
- DB migration and tests: PASS in PGlite (PostgreSQL 19 WASM, single connection)

- Real Postgres: `scripts/test-database.py` PASS on `postgres:17` (Docker, loopback), including new V2
  cross-connection checks (12-way v2 replay, 12-way distinct v2 commits, 8-way adaptive CAS).

**Not run:** Supabase staging, Playwright `npm run test:ux`, load tests, any educational-measurement validation.

## Flags (env, default off)
`LEARNING_V2_EXPOSURE`, `LEARNING_V2_SELECTION`, `LEARNING_V2_REPORTS`,
`LEARNING_V2_MASTERY` (`off` | `shadow` | `on`), `LEARNING_V2_ADAPTIVE`,
`LEARNING_V2_DAILY_LENGTH` (10–15), and `ML_GENERATED_QUESTIONS=1` (ML service).

## Next steps (in order)
Done in the second session: commit, the real-Postgres DB run and the old step 7 follow-ups.
Done in the third session (2026-12-10/11):
- agent sign-off of the taxonomy (fixes applied);
- mapping review, which did not pass, so only reviewed rows are served;
- pilot revisions;
- PROMPTS.md anchors and the level gate;
- wave-1 generation across 7 topics, with up to three revision rounds, for 253 approved items;
- bank re-mapped by blind model labels, with 1,590 objectives served (D20).

See SIGNOFF.md and TASK_REGISTRY "Agent sign-off pass".
1. Done 2026-12-11: the V2 migration is applied to production (data unchanged, verified; see
   RELEASE_CHECKLIST). The code is on GitHub branch `learning-engine-v2` (preview only). Merging to
   `main` and deploying needs the owner's go-ahead. Then roll out flags per RELEASE_CHECKLIST.
2. D17 approved by the owner (2026-12-11).
3. Use the 1,268 "no fit" bank questions to decide taxonomy additions or retirements (D20).
4. Scale generation topic by topic with the PROMPTS.md loop
   (about 10k agent tokens per approved item). Six items are still in `needs_review`.
5. Human spot-check of `machine_reviewed_provisional` items (brand and events first).
6. Playwright `npm run test:ux` with V2 flags on.

## Risks and caveats
- Ability estimates use **authored** difficulty, which is not calibrated. Do not present them as validated measurements.
- Adaptive checks deliberately leave the legacy `user_skill_scores` untouched (D17). This needs product sign-off.
- The question bank is 3,721 with generated items, far below the 8–10k beta target.
- Some changes are always on, not flag-gated:
  - **Roadmap rows:** canonical priorities, and the category "Unassessed".
  - **Difficulty:** no global difficulty min-cap.
  - **Prompts:** rendered with `whitespace-pre-wrap`.
  - **Terms gate:** middleware now applies it to `/skill-check/*`, `/api/learning/*` and `/api/questions/*`.
- **Scratch scripts:** workers left these outside the repo; they are safe to delete:
  - `C:\Users\Alok\gen_tax`
  - `C:\Users\Alok\Desktop\stuff\gen_c2`
  - `/tmp/gen`
