# Sage agent test results

## December 5 handoff baseline

| Check | Recorded result |
|---|---|
| Full unit suite | 254 passed before the agent-core suite was completed. |
| Agent-core suite | 50 passed and two regressions were marked TODO. |
| Evaluation dataset | 8 passed. The mock evaluation also ran on 40 synthetic cases. |
| Database harness | Passed on disposable PostgreSQL 17, including migration replay and concurrency checks. |
| Live Gemini evaluation | Not run. |

The [Handoff](HANDOFF.md) contains the original results and reproduction commands.

## Continuation verification

| Check | Result |
|---|---|
| Agent-core regressions | `node --import tsx --test tests/agent-core.test.ts` passed all 53 tests, including approval enforcement for model-proposed writes. Both original regressions failed before the corresponding fixes. |
| Full unit suite | `npm test` passed all 315 tests with zero TODOs. |
| TypeScript check | `tsc --noEmit --incremental false -p tsconfig.json` passed. |
| Database harness | Passed against disposable PostgreSQL 17. This covered migration replay, permissions, RLS, evidence outbox, and concurrent job claims, budget reservations and plan replacements. |
| Account-export projections | All eight Sage projections executed as `authenticated` on disposable PostgreSQL 17. Two seeded profiles verified the authenticated learner could read only their own. The check covered database projections and permissions. |
| Live Gemini evaluation | Default selection run completed. Gemini 3.1 Flash-Lite passed 35/40 and Gemini 3.5 Flash-Lite passed 33/40. Preview remained rate limited. The previous default returned HTTP 404. [Model evaluation](MODEL_EVALUATION.md) |
| Evaluation harness | The mock exercised all 40 cases with zero spend. A live-mode cap below one request's allowance stopped before the first request. |
| Local Chromium with the agent disabled | A signed-out visit to `/agent` redirected to login with the return path preserved. A local demo learner saw the unavailable screen at desktop and mobile widths. `/api/agent/state` returned `404 agent_unavailable` with `Cache-Control: private, no-store`. |
| Control Centre accessibility smoke test | Chromium with fixture responses verified reduced-motion loading, keyboard focus and activation, transition to the active state, and one polite live announcement. |

## Enabled beta preparation

| Check | Result |
|---|---|
| Unit and TypeScript checks | All 316 unit tests passed, including 54 Sage core tests. TypeScript passed. |
| Proposal expiry | Both worker paths ignore pending plan rows at or after `expires_at`. The regression also confirms that a current proposal holds replanning. |
| Database pause | Disposable PostgreSQL 17 passed migration replay and concurrency tests. The service-role claim regression confirmed that a database pause preserves queued jobs and attempt counts. |
| Release manifest | `node scripts/database.mjs upgrade` reported the current migration plan. |
| Enabled cohort and plan | Chromium ran against Next.js and isolated local Supabase Auth, PostgREST and PostgreSQL with the full migration manifest. A synthetic learner outside the allow-list received HTTP 404, an enrolled learner enabled Sage and received a populated deterministic plan, and a mutation without `Origin` returned HTTP 403. Both model switches were off. |
| Evidence and approval | A skill-score fixture triggered the outbox; authorized cron produced a pending plan proposal. The approval notice was linked to its region and stayed visible when 26 newer completed actions pushed the proposal outside the recent history. Browser approval created a new plan version. |
| Account export HTTP response | Export contained the enrolled learner's Sage settings, plan and approval data. The response had private cache headers and excluded internal undo payloads and the other learner's goal. |
| Global pause over HTTP | Unauthenticated cron returned HTTP 401. During the database pause, workspace state returned HTTP 503 and authorized cron reported `skipped: paused`. Direct service-role claims returned no jobs, and a queued fixture retained zero attempts. |
| Worker cohort enforcement | A focused regression verified that a learner removed from the allow-list has their queued job cancelled before profile reads or plan changes. An enrolled learner's job still ran, and an empty allow-list retained its documented behavior. |
