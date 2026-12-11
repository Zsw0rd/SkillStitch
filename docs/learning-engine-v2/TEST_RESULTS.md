# Test results (2026-12-10, branch learning-engine-v2)

All of these were run in this session. The "Not run" section lists what wasn't.

| Check | Command | Result |
|---|---|---|
| Typecheck | `npx tsc --noEmit -p .` | 0 errors |
| Unit tests (Node) | `npm test` | **426 / 426 pass** (baseline before V2: 367) |
| Lint | `npx next lint` | no warnings or errors |
| Production build | `npx next build` | success; `/skill-check/[skillId]` 3.4 kB |
| Python ML suite | `pytest ml/tests -m "not offline_training"` | **255 passed**, 5 deselected (opt-in training tests) |
| DB migration + tests | PGlite (PostgreSQL 19 WASM) via the `test-database.py` order | PASS, including the re-run; 5 + 4 deliberate mutations all caught |
| DB on real Postgres | `python scripts/test-database.py --allow-test-database` against a disposable `postgres:17` Docker container on loopback | **PASS** (all migrations, re-apply, every SQL test, all concurrency checks) |
| V2 cross-connection concurrency | same run, `check_learning_engine_v2_concurrency` | **PASS**: 12-way v2 replay (one ledger row, one attempt, no duplicate evidence, schedule not re-advanced), 12-way distinct v2 commits (24 exposures, 12 attempts, exact XP, schedule capped at 5), 8-way adaptive CAS in two waves (exactly one winner each) |
| Taxonomy | `python -m ml.taxonomy validate` | ok: 55 topics, 401 subskills, 1,181 objectives |
| Content pipeline | `pytest ml/tests/test_content_pipeline.py` | 10 passed |

New V2 test files: learning-engine-{mastery,adaptive,plan}, canonical-plan,
learning-evidence, learning-profile, adaptive-session, daily-blueprint,
content-quality (Node); test_question_selection_v2, test_assessment_pool,
test_daily_slots, test_generated_serving, test_content_pipeline (Python);
supabase/tests/learning_engine_v2.sql.

## Mandatory scenarios (spec section 20) and where each is covered
| Scenario | Test |
|---|---|
| One correct answer ≠ mastery | learning-engine-mastery |
| Intermediate learner gets easier items; strong learner rises; ≤1 level per step | learning-engine-adaptive, adaptive-session |
| Weak subskills get attention | learning-engine-plan (weakSubskills reasons), daily-blueprint |
| Recently exposed avoided; abandoned still recorded | test_question_selection_v2; serve-time exposure in learning-evidence |
| Limited coverage, transparent fallback, no padding | test_question_selection_v2, test_daily_slots, adaptive pool_exhausted |
| Refresh restores state | adaptive-session (restore), existing assessment-drafts |
| Duplicate submission does not duplicate progress | learning_engine_v2.sql (v2 replay), adaptive final retry |
| Unassessed ≠ weak | learning-engine-plan, canonical-plan, learning-profile |
| Answer keys never exposed | learning-evidence, adaptive-session (public payloads) |
| Legacy scores intact; adaptive commits do not move them | learning_engine_v2.sql (D17 cases) |
| Roadmap and dashboard order agree | canonical-plan |
| Adding resources does not reduce knowledge mastery | by construction: knowledge uses only answer evidence (mastery.ts); curriculumCompletion is separate |
| Retired questions keep historical grading | by construction: sealed tokens carry keys; exposures store question_version; approved items are append-only |

## Agent sign-off pass (2026-12-11)
| Check | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| `npm test` | 427/427 |
| `next lint` | clean |
| `pytest ml/tests -m "not offline_training"` | 260 passed, then 261 (adds question-map gate, check-drafts and level-gate tests) |
| `python -m ml.taxonomy validate` | ok (55 topics, 401 subskills, 1,181 objectives) |
| Content pipeline | 240 approved; round-2 blind solver agreed on 131/132 keys (SIGNOFF.md §3) |
| Re-map (D20) | `pytest` 261 passed (adds the labelled-map serving test). Blind pilot: 99% agreement at confidence ≥ 0.8. Spot-check: 49/50 served labels correct |
| Round 3 and re-map recheck | tsc 0 errors, `npm test` 427/427, lint clean; 253 approved items, 1,590 served objectives |

## Production migration (2026-12-11)
| Step | Result |
|---|---|
| Rehearsal on a copy of production `public` schema and data (Postgres 17) | applied; 50 existing tables unchanged by fingerprint; `learning_engine_v2.sql` tests and V2 concurrency checks pass; re-run is a no-op |
| Production `database.mjs upgrade --apply` then `verify` | applied, verified, re-run no-op; 14 releases recorded |
| Production after apply | 50 existing tables unchanged by fingerprint; 4 new tables with RLS on; grants: service_role only for v2 grading; no browser access to sessions or exposure writes |
| `check-production.mjs --live` | 6/6 OK |

## Not run or not established
- pg_cron scheduling is not simulated in the local runs.
- Playwright UX suite (`npm run test:ux`) and live browser checks of the new UI.
- Load/performance tests of the new endpoints.
- Any educational-measurement validation. The ability model uses authored
  difficulty, which is uncalibrated. No accuracy percentage is claimed.
