# Handoff: Learning Intelligence Engine V2

**Date:** 2026-12-10 · **Branch:** `learning-engine-v2` (local, uncommitted, not pushed) · **Base:** `main` @ `5316552`

Nothing is deployed, nothing is applied to any Supabase database, and every new
runtime path is behind an env flag that defaults to off. With the flags off, request
payloads and DB calls match pre-V2 behaviour, except for the always-on changes listed under "Risks and caveats".

## Start here
1. `docs/learning-engine-v2/README.md`: audit findings and architecture.
2. `docs/learning-engine-v2/DECISIONS.md`: binding decisions D1–D17. Do not re-litigate them without adding a new entry.
3. `docs/learning-engine-v2/TASK_REGISTRY.md`: done and next tasks (ordered list at the bottom).
4. `docs/learning-engine-v2/RELEASE_CHECKLIST.md`: flag rollout order and rollback.
5. Also: `DATA_CONTRACTS.md`, `ADAPTIVE.md`, `CONTENT_GENERATION.md`, `QUALITY_REPORT.md`, `TEST_RESULTS.md` (same folder).

## State at handoff
| Area | Status | Key files |
|---|---|---|
| Pure engine (mastery, adaptive, repetition, daily, plan, flags) | done | `lib/learningEngine/*` |
| Taxonomy (55 topics, 401 subskills, 1,181 objectives) | done, machine-drafted | `ml/data/taxonomy/skills/*.json`, `ml/taxonomy.py` |
| Question → objective map (3,711 rows; 1,600 flagged) | done | `ml/data/taxonomy/question-map.json`, `ml/taxonomy_map.py` |
| ML selection (exclusions, per-skill difficulty, slots, `/assessment/pool`, generated serving) | done | `ml/service.py`, `ml/generated_serving.py` |
| DB migration (exposures, review schedule, reports, adaptive sessions, commit v2) | written, tested in PGlite only | `supabase/migrations/20261210120000_learning_engine_v2.sql`, `supabase/tests/learning_engine_v2.sql` |
| Exposure tracking and evidence commits | done, flag-gated | `lib/learningEvidence.ts`, `lib/cloudSubmissions.ts`, `lib/assessments.ts` |
| Daily blueprint | done, flag-gated | `lib/dailyBlueprint.ts`, `app/api/ai/generate-questions/route.ts` |
| Adaptive skill checks | done, flag-gated | `lib/adaptiveSession.ts`, `app/api/assessments/adaptive/*`, `app/(learner)/skill-check/[skillId]/` |
| Canonical plan (roadmap, dashboard, Sage) | done, **not** flag-gated | `lib/learningPlan.ts`, `lib/gapLogic.ts` |
| Mastery profile API and UI, question reports | done, flag-gated | `lib/learningProfile.ts`, `components/learning/*`, `app/api/learning/profile`, `app/api/questions/report` |
| Admin content-quality page | done | `app/admin/content-quality/`, `lib/contentQuality.ts` |
| Offline content pipeline | done | `ml/content_pipeline/*`, `ml/data/generated/README.md` |
| Pilot content (Python and SQL, L3–5) | 48 approved, 29 need revision | `ml/data/generated/approved.jsonl`, `batches/*` |

## Verified in this session
- `npx tsc --noEmit -p .`: 0 errors
- `npm test`: 426/426 passed
- `npx next lint`: clean
- `npx next build`: success
- `.venv-ml/Scripts/python.exe -m pytest ml/tests -m "not offline_training"`: 255 passed
- DB migration and tests: PASS in PGlite (PostgreSQL 19 WASM, single connection)

**Not run:** real Postgres `scripts/test-database.py`, Playwright `npm run test:ux`, load tests, any educational-measurement validation.

## Flags (env, default off)
`LEARNING_V2_EXPOSURE`, `LEARNING_V2_SELECTION`, `LEARNING_V2_REPORTS`,
`LEARNING_V2_MASTERY` (`off` | `shadow` | `on`), `LEARNING_V2_ADAPTIVE`,
`LEARNING_V2_DAILY_LENGTH` (10–15), and `ML_GENERATED_QUESTIONS=1` (ML service).

## Next steps (in order)
1. Commit the work, excluding files that were untracked before V2:
   `git add -A ':!SkillStitch_Project_Report.docx' ':!supabase/.temp' ':!verify' ':!.claude' && git commit`
2. Run `python scripts/test-database.py --allow-test-database` on a real disposable database.
3. **Needs owner authorisation:** apply the migration to staging, then roll out flags per RELEASE_CHECKLIST.
4. Revise the 29 `needs_review` pilot items as new versions (mostly difficulty relabels and weak scenario distractors).
5. Add difficulty calibration anchors to the generator prompt, then scale generation:
   - L4–5 for all topics first.
   - Then the 8 empty subskills (listed in CONTENT_GENERATION.md).
   - Budget: about 10k agent tokens per approved item.
6. Human review:
   - the taxonomy (`machine_drafted`);
   - the 1,600 low-margin mappings;
   - a sample of the generated items.
7. Smaller follow-ups:
   - wire the V2 profile into daily slots (they currently use legacy-score lanes);
   - return `session_id` from `resumeAssessment`;
   - allow `/skill-check/*` in `signInDestination`;
   - add a roadmap entry point to adaptive checks.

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
