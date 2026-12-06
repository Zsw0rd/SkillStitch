# Sage agent — decision records

1. **One production agent; multi-agent only during development.** The coding-agent hierarchy used to build Sage has no runtime counterpart.

2. **No agent frameworks.** LangChain, CrewAI, AutoGen and vector databases are not used. The needs are one model call per chat turn, a fixed tool registry and a SQL queue, so plain TypeScript plus Postgres is enough.

3. **The outbox is made of triggers on evidence tables, not edits to `vf_commit_assessment`.** This captures every graded write transactionally without touching the grading function. Errors are swallowed in a subtransaction, so the agent can never block grading. If an event is somehow lost, the daily check reconciles the plan anyway.

4. **The queue lives in Postgres (`agent_jobs`), not in an external broker.** It reuses Supabase and enforces per-learner exclusivity with advisory locks. The volume is small: roughly a few jobs per learner per day.

5. **Shared scheduler.** A single sweep enqueues idempotent jobs per learner and local day. There are no per-learner cron entries.

6. **`vercel.json` is unchanged.** The project uses Vercel multi-service config, and Hobby plans limit cron frequency. The scheduler can be triggered three ways:
   - pg_cron, which enqueues jobs only;
   - `/api/agent/cron`, which needs `CRON_SECRET` and an external or Vercel cron;
   - opportunistic `after()` processing after agent mutations.

   Production scheduling must be configured explicitly. See [Operations](IMPLEMENTATION_PROGRESS.md#operations).

7. **Refs instead of ids in model context.** T1 and G1 map to the learner's own rows server-side. A model can never name another learner's records, and it never handles UUIDs.

8. **One model call per chat turn, with no tool-result round trip.** The reply is composed from tool outcomes. This halves cost and latency, and avoids Gemini 3 thought-signature replay complexity.

9. **Budgets are reserved, then settled.** The worst case (input estimate plus maximum output) is reserved atomically, first globally and then per learner, and corrected after the call. A crash leaves a conservative over-count rather than an overspend.

10. **Default model is `gemini-3.1-flash-lite`.** It passed the most fixtures among the complete, error-free runs with fewer forbidden tool proposals and lower cost than 3.5 Flash-Lite. Use `SKILLSTITCH_AI_MODEL` to override it. [Model evaluation](MODEL_EVALUATION.md)

11. **"Unknown" means no evidence.** The planner schedules a baseline check and never treats a missing score as low.

12. **Missed work is capped.** A missed task is carried forward at most 2 times, never exceeds daily capacity, and is then dropped. A learner who misses everything for weeks never sees a growing backlog.

13. **Moderation runs only on model-routed agent turns.** Deterministic commands skip it. The legacy path keeps the original moderation call.

14. **Assist versus autonomous.** In assist mode, a replan triggered by new evidence becomes a proposal; in autonomous mode it is applied. A pending plan proposal suppresses further automatic plan changes until it is decided. This avoids duplicate approvals, but it also delays missed-task rescheduling while the proposal waits.

15. **Model-proposed writes require learner approval.** The live evaluation produced plausible but unintended requests to change plan state. Chat applies the existing approval flow to each model-proposed write, including routine changes. Explicit deterministic commands and background jobs keep their existing policy. [Model evaluation](MODEL_EVALUATION.md)
