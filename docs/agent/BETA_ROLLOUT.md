# Sage controlled beta rollout

## Current production state

The deterministic beta is live for the approved allow-list. The shared database migration, authenticated manual cron, and hosted learner checks passed. The first scheduled Vercel request returned HTTP 200 on December 7 at 09:47:41 IST. Two daily checks and two weekly summaries completed, leaving ten completed jobs and no queued, running or dead jobs. Both Sage model switches remain off. [Hosted test results](TEST_RESULTS.md#december-7-scheduled-production-cron)

## Before a release

- Select the reviewed application revision and an explicit list of eligible learner auth UUIDs. An empty `SKILLSTITCH_AGENT_BETA_USERS` allows every signed-in learner. Confirm the release target and verify the database backup. [Database releases](../DATABASE_RELEASES.md)
- Keep both application flags and both database switches off for migration. Review the release manifest and file checksums with `node scripts/database.mjs upgrade`.
- After release approval, use the project's direct or session-pooler PostgreSQL connection with `psql`. Run `node scripts/database.mjs upgrade --apply`, then `node scripts/database.mjs verify --apply`. Deploy the matching application revision with Sage off. [Database releases](../DATABASE_RELEASES.md)
- If the database CLI is unavailable, `node scripts/export-release-sql.mjs --sage` generates `ml/runtime/sage-release.sql` for the authenticated Supabase SQL Editor. Review the transaction before running it. It applies only Sage, requires the exact recorded checksums of all earlier release entries, and refuses a replay. [Database releases](../DATABASE_RELEASES.md)

## Deterministic pilot

1. Set `SKILLSTITCH_AGENT_BETA_USERS` to the approved comma-separated UUIDs and set the server-only `CRON_SECRET` to at least 24 characters. Supply exact values without trailing newlines when piping into the Vercel CLI. Keep `SKILLSTITCH_AGENT_LLM_ENABLED=false` and `agent_runtime_config.llm_enabled=false`.
2. Enable `SKILLSTITCH_AGENT_ENABLED` and set `agent_runtime_config.enabled=true` for the singleton `where id` row. Set `CRON_SECRET` in the Vercel Production environment before deploying so Vercel sends it as a Bearer token to `GET /api/agent/cron`.
3. Confirm `/api/agent/state` returns HTTP 200 for an enrolled learner and HTTP 404 `agent_unavailable` for a signed-in learner outside the cohort. Enable Sage from `/agent`, check its plan, approve or decline a proposal, and download an account export. Verify a mutation without an `Origin` header returns HTTP 403.
4. Check that cron returns HTTP 401 without authorization. With authorization and a running beta, a successful response reports `enqueued`, `claimed`, `done`, `retried`, `dead`, and `cancelled`. Check queue age and status and investigate `agent_job_finish_failed` in application logs.

Vercel Hobby dispatches the worker once daily between 04:00 and 04:59 UTC. Sage mutations can also start a bounded worker batch after the response. When `pg_cron` is available, the migration installs `vf-agent-schedule-sweep` and `vf-agent-prune` for database sweeps and pruning. Preview deployments use a manual authorized GET. [Vercel cron management](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs) · [Hobby timing limits](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing)

```sql
select status, count(*), min(run_after)
from public.agent_jobs
group by status;
```

## Model calls

Google AI Studio listed the SkillStitch project as Free tier on December 7. The masked key listed under that project matched the production Vercel key's suffix. Before any model-enabled expansion, verify paid-tier billing, age and use eligibility, and region coverage. Set limits in `agent_runtime_config`, review the live evaluation, and set `SKILLSTITCH_AI_MODEL` if the deployment pins a different model. Enable `SKILLSTITCH_AGENT_LLM_ENABLED` and `agent_runtime_config.llm_enabled` only after those decisions. Verify calls and cost in `agent_usage_daily` and confirm that model-proposed writes remain pending until learner approval. [Security and privacy](SECURITY.md) · [Model evaluation](MODEL_EVALUATION.md)

## Pause or remove access

- To suspend Sage model calls, set `agent_runtime_config.llm_enabled=false`. Deterministic Sage remains available while the agent switch is on. Legacy mentor chat has its own behavior when a request falls outside the Sage agent path.
- To pause Sage across the cohort, set both database switches to `false`. `/api/agent/state` should return HTTP 503 `agent_paused_globally` with the app flag on. Authenticated cron returns `{ "ok": true, "skipped": "paused" }`, and queued jobs keep their status. Work already claimed can finish. Check for remaining `running` jobs before declaring the worker idle.
- To remove one learner, disable their agent profile and clear `paused_until`, cancel their queued jobs, and remove their UUID from the allow-list. The Control Centre's **Turn off** action disables the profile and cancels queued jobs before the allow-list is updated. Workers cancel jobs for excluded users before loading their profiles. Disabling the profile also stops future scheduling for that learner. Verify the removed learner receives HTTP 404 `agent_unavailable`. Disable the application flag if the cohort becomes empty.
- For a wider shutdown, disable the application flag and deploy without the Sage cron entry. Stop any separately configured external scheduler. Keep agent data and migration checksums for recovery. [Database releases](../DATABASE_RELEASES.md)
