# Sage agent — known issues and limitations

## Validation limits

- **Educational validity.** Planner weights (`DEFAULT_PLANNER_WEIGHTS`) and autonomy defaults are initial heuristics. Measuring learner outcomes remains future work.
- **Small evaluation.** The 40-case synthetic model benchmark measures relative tool-calling performance. Live Gemini use in the beta requires verification of paid-tier billing and learner eligibility. [Model evaluation](MODEL_EVALUATION.md)

## Operational

- **Scheduled execution.** Production Vercel cron is registered for 04:00 UTC daily. Manual authenticated execution and the first scheduled invocation both passed. Supabase `pg_cron` handles database sweeps and pruning. [Scheduled production cron](TEST_RESULTS.md#december-7-scheduled-production-cron)
- **Inline worker scope.** A bounded inline `after()` worker can process another enrolled learner's ready job. It is limited to three jobs with a six-second budget.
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
