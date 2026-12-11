# Task registry

Status: ✅ done · 🔄 in progress · ⏳ ready · ⛔ blocked. "Tier" is the model
tier that did or should do the work. Update this file whenever a task changes state.

## Cycle A: foundations
| ID | Task | Tier | Files owned | Status |
|---|---|---|---|---|
| LE-A0 | Audit, decisions, contracts, taxonomy validator | orchestrator | docs/learning-engine-v2/*, lib/learningEngine/types.ts, ml/taxonomy.py | ✅ |
| LE-A1 | Pure engine: mastery, adaptive, repetition, daily, plan, flags and tests | sonnet | lib/learningEngine/*, tests/learning-engine-*.test.ts | ✅ 33 tests |
| LE-A2 | ML selection: exclusions, per-skill difficulty, metadata | sonnet | ml/service.py (assessment), ml/assessment_selection.py, lib/localMl.ts | ✅ 9 new tests; orchestrator fix: taxonomy objectives only |
| LE-A3 | Additive migration: exposures, review schedule, reports, adaptive sessions, commit v2 | opus | supabase/migrations/20261210120000_learning_engine_v2.sql, supabase/tests | ✅ passes in PGlite; not yet run on real Postgres |
| LE-A4 | Offline content pipeline | sonnet | ml/content_pipeline/*, ml/data/generated/* | ✅ 10 tests |
| LE-C1..C4 | Taxonomy for 55 topics (4 batches) | sonnet | ml/data/taxonomy/skills/*.json | ✅ 401 subskills, 1,181 objectives, validator clean; machine_drafted |

## Cycle B: integration (depends on A)
| ID | Task | Depends | Status |
|---|---|---|---|
| LE-B1 | Serve-time exposure recording plus exclusion lists into ML calls; commit through v2 with evidence (flag-gated) | A1 A2 A3 | ✅ opus; course checks may revise |
| LE-B2 | Shadow mastery API (`/api/learning/profile`), confidence and subskill UI, question-report button and API | A1 A3 | ✅ sonnet |
| LE-B3 | Canonical plan in roadmap generate, roadmap UI and dashboard (unassessed → diagnose lane) | A1 | ✅ 43 tests across 4 files |
| LE-B4 | Question → subskill/objective mapping (embedding nearest objective, margin flags) | C1–C4 | ✅ 3,711 mapped, 1,600 flagged for review, 8 empty subskills |
| LE-B5 | Pilot generation: Python and SQL batches (generator ≠ blind solver ≠ reviewer) | A4 C1 | ✅ 77 drafts → 48 approved, 29 need revision |
| LE-B6 | Daily blueprint selection (weakness, misunderstood, retention, challenge) | B1 | ✅ |

## Cycle C: adaptive and release
| ID | Task | Status |
|---|---|---|
| LE-C5 | Adaptive skill assessment endpoint over `assessment_sessions` (CAS per step, restore, final commit v2) | ✅ (+D17) |
| LE-C6 | Admin content-quality view: coverage, exposure, p-values, distractor rates, reports | ✅ |
| LE-C7 | Scale generation toward the beta target (8–10k approved), quality gates first | ⏳ |
| LE-C8 | Shadow comparison report: legacy score vs V2 estimate on real data | ⏳ needs production data and authorisation |
| LE-C9 | Serve approved generated items behind `ML_GENERATED_QUESTIONS=1` | ✅ 48 exported |

## Follow-ups done (2026-12-10, second session)
| Task | Status |
|---|---|
| Real-Postgres run of `test-database.py` (postgres:17, Docker) plus new V2 cross-connection checks | ✅ |
| `resumeAssessment` returns `session_id`; daily and practice report buttons carry it (exposed only when exposure or reports flag is on) | ✅ |
| `/skill-check/<uuid>` accepted by `safeNextPath` and `signInDestination` | ✅ |
| Roadmap links to adaptive checks (atlas dock and list view) when `adaptiveEnabled()` and not demo | ✅ |
| Daily slots use V2 profile lanes when `LEARNING_V2_SELECTION=1` and `LEARNING_V2_MASTERY=on`; legacy lanes otherwise | ✅ |

## Agent sign-off pass (2026-12-10/11)
| Task | Status |
|---|---|
| Taxonomy review and id-stable fixes, marked `machine_reviewed` | ✅ SIGNOFF.md §1 |
| Question-map review (260 rows): not signed off; service serves reviewed rows only (D18) | ✅ SIGNOFF.md §2 |
| PROMPTS.md anchors, `check-drafts`, objective level gate (D19) | ✅ |
| Pilot revisions plus wave 1 across 7 topics, with one revision round each: 240 approved | ✅ SIGNOFF.md §3 |
| `export-serving` (240 rows) and content coverage re-exported | ✅ |
| Round 3 on the 19 leftover items: 13 approved, giving 253 in total; serving re-exported (253) | ✅ |
| Bank re-mapped by blind model labels; 1,590 served objectives (D20) | ✅ SIGNOFF.md §2 |

## Next (ordered)
1. Supabase migration. The only project, `duklscnzisneioiwgfao`, appears to be
   production, so it needs explicit owner authorisation, or a separate staging
   project. Then roll out flags per RELEASE_CHECKLIST.
2. Product sign-off on D17.
3. Use the 1,268 "no fit" bank questions to decide on taxonomy additions or
   retirements. Label new bank questions with `merge-labels` (D20).
4. Keep scaling generation topic by topic (L4–5 first) with the PROMPTS.md
   loop. Six items are still in `needs_review` after round 3.
5. Human spot-check of the `machine_reviewed_provisional` items, brand and
   events first.
6. Id-alias migration for the 5 deferred taxonomy moves.
7. Shadow-mode comparison (LE-C8) once exposure data exists. Calibrate
   generated difficulty against it.
8. Playwright `npm run test:ux` with the V2 flags on.
