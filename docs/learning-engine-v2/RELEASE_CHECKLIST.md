# Release checklist and rollback

Nothing in V2 is live. Every step that touches production needs explicit owner
authorisation. All flags default to off, and with them off the request payloads
and database calls match the pre-V2 code (asserted in tests).

## 1. Before any rollout
- [x] Run `python scripts/test-database.py --allow-test-database` against a real
      disposable PostgreSQL database. Done 2026-12-10 on `postgres:17` (Docker,
      loopback), including V2 cross-connection concurrency checks. Not yet run
      on a Supabase instance.
- [x] Applied `supabase/migrations/20261210120000_learning_engine_v2.sql` to **production**
      on 2026-12-11. The owner chose no Supabase branch.
      - Rehearsal: a copy of production's `public` schema and data in Postgres 17.
        Existing tables were unchanged by fingerprint, the V2 SQL tests and
        concurrency checks passed, and re-applying was a no-op.
      - Production: applied with `node scripts/database.mjs upgrade --apply`
        (verify-full TLS), and `verify` passed.
      - Afterwards: the fingerprint of all 50 existing tables was unchanged; the
        4 new tables have RLS on; the grants match the tests; the six
        `check-production.mjs` public checks were OK.
      - Backups: `skillstitch-backups/prod-*-20261211-predv2.*`, outside the repo.
      - App code is **not** deployed to production. The V2 flags are unset (off).
- [ ] Rebuild the ML artifacts only if serving generated items:
      `python -m ml.content_pipeline export-serving` (the output is committed).
- [x] Agent review of generated items (independent reviewer + blind solver per
      batch; SIGNOFF.md §3). Human spot-check still recommended for scenario
      topics (`machine_reviewed_provisional`).
- [x] Taxonomy signed off as `machine_reviewed` after fixes (SIGNOFF.md §1).
- [x] Question-to-objective map: the embedding map failed (58% wrong, D18).
      The bank was re-mapped by model labels. 1,590 objectives are served: 237
      reviewed plus 1,353 labels at confidence ≥ 0.8, with 49/50 correct in a
      spot-check (D20, SIGNOFF.md §2).
- [ ] Optional human spot-check of ~50 served labels and ~50 provisional
      generated items.
- [x] Product sign-off on D17 (approved by the owner, 2026-12-11).

## 2. Rollout order (one flag at a time; watch errors and latency for each)
| Step | Env flag(s) | Requires | Observe |
|---|---|---|---|
| 1 | `LEARNING_V2_EXPOSURE=1` | migration applied | exposure insert error logs; v2 commit success; `learning_v2_commit_unavailable` must stay 0 |
| 2 | `LEARNING_V2_SELECTION=1` | step 1 | `coverage: "limited"` rate, ML latency (exclusion lists add payload) |
| 3 | `LEARNING_V2_REPORTS=1` | migration | report volume and the 30/day cap |
| 4 | `LEARNING_V2_MASTERY=shadow` | step 1 | `/api/learning/profile` compares legacy and V2 for staff; learners see nothing |
| 5 | `ML_GENERATED_QUESTIONS=1` (ML service env) | export-serving files | p-correct per generated item in the admin view |
| 6 | `LEARNING_V2_ADAPTIVE=1` | steps 1, 4 | 409 rate (stale steps), completion rate |
| 7 | `LEARNING_V2_MASTERY=on` | ≥ 2 weeks of shadow data reviewed | learner feedback |
| opt | `LEARNING_V2_DAILY_LENGTH=12` | step 2 | daily completion rate |

Vercel: set env per environment (`vercel env add`); flags are read at request
time, so a redeploy is needed only where env changes require one.

## 3. Rollback
- **Fastest:** unset the flag. All V2 runtime paths are flag-gated, and the
  legacy paths are unchanged.
- **Commit path:** with `LEARNING_V2_EXPOSURE` off, commits use v1
  `vf_commit_assessment` exactly as before. Adaptive grades fail closed (503)
  rather than falling back to v1.
- **Database:** the migration is additive. Leaving its tables in place is
  harmless. A commented rollback block at the end of the migration drops v2
  objects. Run it only after all flags are off, and note that it deletes
  exposure and report history.
- **Roadmap rows:** `roadmap/generate` now stores category `Unassessed` and
  canonical priorities. That change is not flag-gated (LE-B3). Reverting means
  reverting the LE-B3 files and regenerating roadmaps. Old values remain
  derivable from scores.

## 4. Known non-flagged changes
- Canonical plan (LE-B3): roadmap order and dashboard order now agree, and
  unassessed skills show as "Not assessed" rather than "Missing".
- ML service: per-skill difficulty with no global min-cap (D6). Fallbacks are
  reported. A mixed-coverage multi-skill request is no longer capped to the
  weakest bank.
- Prompts render with `whitespace-pre-wrap` (needed for code snippets).
- Middleware: `/skill-check/*`, `/api/learning/*` and `/api/questions/*` are
  terms-gated like other learner routes.
