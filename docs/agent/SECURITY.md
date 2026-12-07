# Sage agent — security and privacy

## Trust boundaries

- **Identity** comes only from `supabase.auth.getUser()` on the server, and every tool receives `ctx.userId` from it. Model output and request bodies never supply a user id.
- **Model output is a proposal.**
  1. `executeTool` rejects unknown tool names.
  2. It validates the arguments with strict zod schemas, so unknown keys fail.
  3. It applies `toolPolicy`. Every model-proposed write waits for the learner's approval, including routine changes to their plan and settings. Read tools and explicit deterministic commands follow their existing policy.
  4. It confirms ownership through `user_id` predicates or RPCs that check ownership.
- **Untrusted input:** bounded track, skill, goal and task labels are cleaned of control characters and angle brackets inside `<LEARNER_CONTEXT>`. The system prompt treats that block as data. The current message and bounded conversation history remain untrusted even when they contain markup or ask Sage to bypass policy.
- **Chat access.** Learners can read their Sage conversations. Assigned mentors can read and participate in human mentor conversations. Administrator moderation keeps its database access to both types.
- **Message authorship.** Signed-in learners and mentors write their own messages through authenticated permissions. The chat server validates conversation ownership and type before using the service-role function to save a Sage reply. The demo server keeps replies in its isolated guest store. Chat history remains untrusted input for permission decisions.

## Integrity guarantees

- Agents cannot write any of the following. No tool touches them, and the agent tables have no FK path that changes them:
  - `user_skill_scores`, `user_stats` (XP, level, streak), the attempt tables, `course_assessments` and `vf_submission_ledger`;
  - `roadmap_courses.completed` and `user_roadmap` progress;
  - auth and staff tables;
  - other learners' rows.
- Task "done" is self-reported planner state in `agent_plan_tasks` only.
- Hidden answers stay sealed in the existing assessment tokens. The agent never reads attempt answers.
- `vf_agent_replace_plan` raises (42501) if any task references a resource or carried task the learner does not own. The composite FK `(plan_id, user_id)` blocks tasks being attached to another learner's plan.

## Abuse controls

| Control | How it is enforced |
|---|---|
| Duplicate execution | Unique `(user_id, idempotency_key)` on actions; conditional status transitions for approve and undo; dedupe keys on jobs and notifications. |
| Concurrency | Optimistic plan version in `vf_agent_replace_plan`, plus an advisory lock per learner; queue claims are exclusive per learner. |
| Resource limits | `agent` operation budget (30 per minute, 400 per day); at most 3 tool calls and 1 model call per turn; bounded context (6 turns, 4,000 characters, top 6 skills, 12 tasks); 60 tasks per plan; 40 memory items; 5 active goals; 20 s model timeout; job batches capped by count and time. |
| Spend | Atomic global and per-learner daily token, call and cost budgets; global kill switches (`agent_runtime_config.enabled`, `llm_enabled`) and env flags. |
| CSRF | Strict same-origin check (an `Origin` header is required) on every agent mutation route. |
| Cron endpoint | Bearer `CRON_SECRET` (at least 24 characters), compared with a timing-safe SHA-256 comparison. |

## Privacy

- **Data sent to Gemini:** the current chat message, up to 6 recent chat turns, and selected planning context such as track, level, up to 6 skill scores, up to 5 goal titles, up to 12 task titles, weekly minutes, the date and timezone.
- **Profile data:** the context builder excludes account fields such as full name, email, résumé and education details. Learner-entered chat messages and titles can contain personal information.
- **Account export** (`lib/account.ts`) includes the agent profile, goals, plans, tasks, memory, actions (without undo payloads), notifications and daily usage.
- **Deletion:** every agent table cascades from `auth.users`.
- **Retention:** done jobs are kept 14 days, dead jobs 45 days, model calls 90 days, and notifications until they expire (30 days).

## Before production access

1. Use a paid-tier Gemini key. Google's pricing page lists free-tier content as "used to improve our products".
2. Confirm the beta audience and use case meet Google's terms before sending learner data. The Gemini API terms limit use to professional or business purposes and restrict API clients directed at or likely to be used by people under 18. Paid Services have separate data handling terms, including limited logging for abuse detection and required disclosures. Confirm active billing for the production project and review availability in the cohort's regions. [Gemini API terms](https://aistudio.google.com/docs/terms) · [Available regions](https://aistudio.google.com/docs/available-regions)
3. Configure `agent_runtime_config` budgets for the expected cohort.
4. Set `CRON_SECRET` and a scheduler.
5. Run the production migration only via `node scripts/database.mjs upgrade --apply` after CI is green.
