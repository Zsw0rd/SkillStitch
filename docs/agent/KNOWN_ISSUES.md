# Sage agent — known issues and limitations

## Not yet validated

- **Educational validity.** Planner weights (`DEFAULT_PLANNER_WEIGHTS`) and the autonomy defaults are initial heuristics. They have **not** been validated with real learners.
- **Hosted rollout pending.** Verification covers the disposable PostgreSQL 17 harness and an isolated local Supabase instance with synthetic learners. [Test results](TEST_RESULTS.md)
- **Small evaluation.** Model results in `MODEL_EVALUATION.md` come from a 40-case synthetic dataset. They indicate relative behaviour, not production accuracy.

## Operational

- **No automatic scheduler on Vercel.** `vercel.json` has no cron entry, so production must configure one of these:
  - an external or Vercel cron calling `GET /api/agent/cron` with `CRON_SECRET`;
  - pg_cron, which only enqueues jobs: workers still run through the cron route or after agent mutations.
- **Inline worker scope.** The inline `after()` worker processes any learner's ready jobs, up to 3 jobs in 6 s, so one request may do another learner's routine work.
- **Proposal blocking.** A pending plan proposal suppresses automatic plan changes, including missed-task rescheduling, while it awaits a decision. The Control Centre explains the hold. The worker stops applying the hold at expiry, even before the scheduler updates the stored status.
- **Approximate context dates.** `loadSageContext` uses the server's view of the learner's local date. A task list near midnight may lag by one plan refresh.
- **Budget day boundary.** Budgets reset at UTC midnight. The existing Sage subscription message limit still applies on top of them.

## Product limits (MVP scope)

- Notifications are in-app only. There is no email or push.
- No job applications, browsing, browser automation, payments or institutional features.
- Weekly summaries are template-based and deterministic, with no LLM.
- There is no free-text memory. Only structured constraints (blocked dates) and settings are stored.
- Undo is available for 7 days and only for actions with recorded undo data. Plan restores create a new version rather than rewriting history.

## Pre-existing, observed during the audit (not changed)

- `chat_msg_insert` lets learners write `ai`-role rows into their own AI conversation. Agent permissions never rely on chat history.
- The legacy Sage path sends the API key in the URL query string, which is the existing `lib/gemini.ts` behaviour. The new provider uses a header.
