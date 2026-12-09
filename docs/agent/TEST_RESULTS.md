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

## Release candidate

Draft PR #21 at `ba1db61` passed 319 unit tests, a production build on Next.js 15.5.29, and the disposable PostgreSQL harness. The exact-head local HTTP smoke used two enrolled synthetic learners and one excluded learner in isolated Supabase Auth. It verified independent plans and exports, rejection of an attempt to approve another learner's proposal, cancellation of a job for an excluded learner, and preservation of the queue during a global pause. [Release candidate](https://github.com/Zsw0rd/SkillStitch/pull/21)

All three hosted GitHub Actions checks and the Vercel preview checks passed for the draft candidate. [Hosted verification](https://github.com/Zsw0rd/SkillStitch/actions/runs/47634117323)

During candidate preflight, production read-only checks matched all nine predecessor checksums. The Sage tables and migration entry were still absent, and the dashboard supplied only a connection template. The hosted verification below records the subsequent release.

## Hosted deterministic beta verification

- A host-verified TLS connection and a current-user Windows-encrypted PostgreSQL archive preceded the release. The archive contained the application and Auth tables, passed full archive decoding, and matched its original bytes after decryption. The production migration ledger recorded `d6b401cc291329b4123fd6e98efdcc8b21903fe8b123031814524af7cfd122f2`.
- PR #21 merged as `828e4d1` and the production workflow passed. Vercel rejected the initial deploy because the CLI retained a trailing newline in the cron secret. Writing the exact environment values and redeploying the same commit recovered the release. [Reviewed PR](https://github.com/Zsw0rd/SkillStitch/pull/21) · [Production deployment](https://vercel.com/zsw0rds-projects/skillstitch/3QknKiWkcaT9DSnHRQVSu12PY76A)
- Two synthetic learners passed hosted sign-in, independent plan generation, proposal approval, cross-account denial and private account exports. The authenticated exclusion control received HTTP 404. Signed-out and origin checks passed. Chromium confirmed access in the owner's signed-in Control Centre.
- Authenticated cron passed with the runtime paused and after activation. The Vercel dashboard lists `/api/agent/cron` as active daily at 04:00 UTC. Its first scheduled invocation had yet to run when QA finished. [Vercel cron settings](https://vercel.com/zsw0rds-projects/skillstitch/schedules/cron-jobs)

### December 6 hosted follow-up

- Both enrolled synthetic learners signed in through hosted Supabase and received existing plans. A chat request for today's plan ran the deterministic `get_today_plan` action. An open-ended request returned the model-off fallback, and the other learner received HTTP 403 for the first learner's chat.
- `Pause Sage` produced an undoable action. The other learner received HTTP 409 for the undo request. The owner undid the pause, restoring the original profile status, pause date and plan.
- A non-owner's notification read request left the notification unread. The owner marked it read. A subsequent read-only database check confirmed the update, six completed Sage jobs and zero rows in the Sage model-call ledger.

### December 7 scheduled production cron

- Vercel CDN request logs returned one `GET /api/agent/cron` request in the 04:00–05:00 UTC window. The request came from `vercel-cron/1.0` at 04:17:41.138 UTC (09:47:41.138 IST), returned HTTP 200, and matched `dpl_3QknKiWkcaT9DSnHRQVSu12PY76A`. Runtime stdout retention was one hour. The request record came from `vercel logs requests`. [Production deployment](https://vercel.com/zsw0rds-projects/skillstitch/3QknKiWkcaT9DSnHRQVSu12PY76A)
- Read-only production Supabase checks found two `daily_check` jobs and two `weekly_summary` jobs completed at 04:17:44–45 UTC. The queue had ten `done` jobs and zero queued, running or dead jobs. The deterministic runtime was enabled, the database LLM switch was off, and the Sage model-call ledger still had zero rows.

### December 7 model access check

Google AI Studio listed the SkillStitch project as Free tier and offered **Set up billing**. The masked key listed under that project matched the suffix of the Vercel production key in a read-only comparison. Paid-tier billing and age and use eligibility remain open if model-enabled expansion is requested. [Controlled beta rollout](BETA_ROLLOUT.md#model-calls)

## Local chat privacy follow-up

- `node scripts/test-sage-chat.mjs` exercises the normal Next.js routes against isolated Supabase Auth and PostgreSQL. The owned human thread regression failed before the fix and passed with the new migration active. Sage returned HTTP 403 without writing messages to that thread, returned a deterministic plan reply in an owned AI thread, and the human mentor endpoint still accepted a message in the human thread.
- The disposable PostgreSQL 17 harness applied the full manifest, replayed the release migrations, and verified that authenticated users can create both conversation types and cannot change the type afterward. Normal mentor attachment and chat clearing passed.
- All 319 unit tests passed. TypeScript and ESLint passed.
- On December 7, the release CLI ran against disposable PostgreSQL 17 with all ten preceding checksums recorded. Verification rejected the missing chat ledger entry, and upgrade rejected a mismatched predecessor. With the valid ledger restored, upgrade applied only the chat migration. Verification and a subsequent upgrade passed and preserved all ledger timestamps.

## December 7 chat privacy release

- PR #22 head `aa49418` passed all three PR Verify jobs and the Vercel preview check. The merged commit passed all three checks on main. [Main Verify](https://github.com/Zsw0rd/SkillStitch/actions/runs/47775867666) · [PR Verify](https://github.com/Zsw0rd/SkillStitch/actions/runs/47774874709) · [Reviewed PR](https://github.com/Zsw0rd/SkillStitch/pull/22)
- A fresh production PostgreSQL archive used a verified TLS connection. The archive was encrypted to the current Windows user and passed catalog inspection and full archive decoding.
- The production ledger matched all ten predecessor checksums. Both `node scripts/database.mjs upgrade --apply` and `node scripts/database.mjs verify --apply` passed. The ledger recorded `20261206120000_chat_conversation_type.sql` at 07:55:28 UTC (13:25:28 IST) with SHA-256 `b175e1a42575fc19d6a208e56cda78a8fa165c2cf85f140ce2ce78ef6c495af8`. The conversation type trigger was present after the upgrade. [Database releases](../DATABASE_RELEASES.md)
- PR #22 merged as `fa58d50`. The merge tree exactly matched the tested PR tree. The GitHub-triggered Vercel deployment `dpl_41azoN475HtDdTeLHLjvzUWPcQQk` reached Ready for that commit. The deployment ID confirmed that it served `skillstitch.in`. All six public availability checks passed. [Merged PR](https://github.com/Zsw0rd/SkillStitch/pull/22) · [Production deployment](https://vercel.com/zsw0rds-projects/skillstitch/41azoN475HtDdTeLHLjvzUWPcQQk)
- The hosted synthetic regression passed. Sage returned HTTP 403 for an owned human thread and persisted no message. In an owned AI conversation, Sage returned and stored a deterministic plan with the LLM off. The mentor route persisted exactly one synthetic message in the human thread. Both temporary fixtures were removed. A read-only database check confirmed that Sage was enabled, the model switch was off, and both the model-call ledger and the release fixture count were zero.

## Local chat and planner hardening

- The PostgreSQL 17 harness replayed the full migration manifest. The new checks covered mentor read isolation, authenticated message author restrictions, administrator moderation, the service-only AI writer and its ownership lock, and normal mentor messaging.
- The isolated Next.js and Supabase journey signed in a learner and assigned mentor. The learner received and read a stored deterministic Sage reply. The mentor received HTTP 404 for the AI thread, could read the human thread and could send a reply back to the learner.
- The legacy and demo HTTP paths returned and stored replies using a mock Gemini transport that required header credentials. The demo database API rejected an assistant message submitted directly by the browser. The check used the local guest service and made no calls to Google.
- The Asia/Kolkata midnight regressions covered a plan read spanning the date rollover and a one-day plan awaiting its next local-day refresh. All 323 unit tests passed.
- The production Next.js build passed compilation, lint, TypeScript, and generation of all 75 static pages.

## December 8 chat and planner hardening release

- PR #27 head `5d5d21b` was rebased onto `main` at `f4748ec`. The range diff confirmed the patch was unchanged, and the candidate included four newer `main` commits. All 327 local unit tests passed against the exact candidate, the production build generated 76 pages, and all three PR Verify jobs and the Vercel preview check passed. [PR Verify](https://github.com/Zsw0rd/SkillStitch/actions/runs/48043470414) · [Reviewed PR](https://github.com/Zsw0rd/SkillStitch/pull/27)
- During approved maintenance, public aliases returned a maintenance response, redirected to the primary domain, or required authentication. The cutover waited out the old deployment's 300-second maximum request duration. A fresh PostgreSQL backup used verified TLS, was encrypted, and passed full archive decoding.
- The production release ledger matched all 11 earlier migration checksums. `20261207120000_sage_chat_privacy.sql` applied and passed verification with SHA-256 `3300a0be43b513d260ef91192567f247c160be2cb2c125085b28091ed1927364`. [Database releases](../DATABASE_RELEASES.md)
- Staged Vercel deployment `dpl_Aj64d5ADHAjCVBXDc2hEt15nAvCT` was promoted to `skillstitch.in` at 19:34:40 IST, ending about six minutes of maintenance. All six public availability checks passed. [Promoted deployment](https://vercel.com/zsw0rds-projects/skillstitch/Aj64d5ADHAjCVBXDc2hEt15nAvCT)
- The hosted synthetic check verified that the learner received a stored deterministic Sage reply. The assigned mentor received HTTP 404 for the Sage thread and zero rows when reading it directly through the authenticated database policy. Both parties could send and read messages in the shared human thread. The temporary role changes, assignment and threads were cleaned up.
- PR #27 merged as `c428ce1`. The merged tree matched the tested candidate, and all three Verify SkillStitch jobs passed on main. Vercel deployment `dpl_6aqH7gQKgkMFNgJMzFb5aNTkx5yo` matched the merged commit and served the primary domain. The synthetic chat and six public availability checks passed again on that deployment. [Merged PR](https://github.com/Zsw0rd/SkillStitch/pull/27) · [Main CI](https://github.com/Zsw0rd/SkillStitch/actions/runs/48077328490) · [Current deployment](https://vercel.com/zsw0rds-projects/skillstitch/6aqH7gQKgkMFNgJMzFb5aNTkx5yo)

The production read-only check found all 12 migration records, service-role-only access to the trusted writer, and no temporary fixture threads or mentor roles. The Sage model switch remained off and its model-call ledger was empty. Vercel request logs showed zero HTTP 5xx responses on the three chat routes between reopening and the final verification.
