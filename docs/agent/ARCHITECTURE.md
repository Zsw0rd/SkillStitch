# Sage agent — architecture

Sage is one production agent. Gemini is a replaceable reasoning component behind a provider interface; planning, scheduling, monitoring and rescheduling are deterministic TypeScript and never need a model.

## Layers

| Layer | Responsibility | Code |
|---|---|---|
| Deterministic | Ranking, scheduling, workload caps, missed-task carry-forward, weekly summaries, job handling | `lib/agent/planner.ts`, `lib/agent/worker.ts`, `lib/agent/store.ts` |
| Semantic (existing BGE ONNX) | Resource retrieval and question selection (unchanged) | `ml/service.py` via `lib/localMl.ts` |
| LLM (Gemini) | Free-text understanding in Sage chat and structured tool proposals only | `lib/ai/*`, `lib/agent/orchestrator.ts` |

## Request paths

**Sage chat** (`app/api/chat/send/route.ts`):

1. The existing auth, ownership, operation-budget and Sage message-budget checks run unchanged.
2. When the agent is off for a learner, the original Sage path runs. Its only change is that history now uses the latest 20 messages.
3. When the agent is on, `handleSageMessage` runs:
   - It first tries the deterministic intent matcher. Commands like "make a plan" and "what should I do today" use no model.
   - Otherwise it makes **one** budget-guarded model call (`guardedGenerate`). That call has tool declarations, a static system prompt and a minimal context, where database ids are replaced by refs such as T1 and G1.
   - Tool calls are resolved to ids the learner owns and executed through the registry. There are at most 3 tool calls.
   - The reply is composed deterministically, with no second model call.
   - If the budget is exhausted or the provider fails, Sage falls back to a deterministic reply that includes today's plan.

**Control centre** (`/agent`):

- The UI calls `app/api/agent/{state,control,actions,notifications}`.
- Every mutation runs:
  1. the strict same-origin check;
  2. verification of the session user;
  3. exclusion of demo sessions;
  4. the feature flag, beta allow-list and DB kill switch;
  5. the `agent` operation budget;
  6. zod parsing in strict mode.

**Background:**

- **Outbox.** Triggers on `user_skill_scores` (score), `roadmap_courses` (completed false→true) and `practical_run_results` insert one job per transaction into `agent_jobs`. This happens in the same transaction as grading, so it is the outbox. Failures are swallowed so grading can never fail because of the agent.
- **Shared scheduler.** `vf_agent_schedule_sweep` enqueues idempotent `daily_check` jobs (keyed by learner and local date) and `weekly_summary` jobs (keyed by learner and ISO week).
  - It runs from pg_cron hourly when the extension exists, and from `GET /api/agent/cron` when called (Bearer `CRON_SECRET`).
- **Workers.** `runAgentWorker` claims jobs with `vf_agent_claim_jobs`:
  - `FOR UPDATE SKIP LOCKED`, with a visibility timeout;
  - at most one running job per learner, enforced by an advisory lock plus a running-job check;
  - recovery of stale jobs.
  - It is invoked by the cron route and opportunistically via `after()` following agent mutations. Its handlers are deterministic.

## Tool registry (`lib/agent/tools.ts`)

| Tool | Kind | Approval |
|---|---|---|
| `get_today_plan`, `explain_plan` | read | none |
| `generate_plan`, `restore_plan`, `reschedule_task`, `update_task_status`, `set_availability`, `add_unavailable_dates`, `pause_agent` | write, undoable | see the autonomy rules below |
| `create_goal`, `update_goal` | write, major | always, except direct learner actions in the control centre |

**Policy** (`toolPolicy`):

- Disabled: no tools at all.
- Paused: no agent-initiated writes.
- `requireApproval` from the caller always applies.
- Autonomy levels:
  - `suggest`: every agent-initiated write needs approval.
  - `assist` (the default): routine rescheduling and settings-driven replans run automatically, but evidence-driven replans need approval.
  - `autonomous`: routine replans run automatically. Goal changes still need approval.
- Turning off auto-reschedule makes agent-initiated `generate_plan` require approval.
- A model-selected write always requires learner approval. This applies across autonomy settings. Deterministic commands and background jobs continue to use their own tool policy.

**Every write:**

1. creates an `agent_actions` row keyed by `(user_id, idempotency_key)`, so a replay returns the recorded outcome;
2. moves through conditional status transitions (`pending_approval → approved → executed/failed`, and `executed → undoing → undone`);
3. stores undo data server-side only.

## Data model (migration `20261205140000_sage_agent.sql`)

| Table | Purpose |
|---|---|
| `agent_runtime_config` | Global kill switch and budgets. A single row; service role only. |
| `agent_profiles` | Status, autonomy, permissions, timezone, availability and horizon. |
| `agent_goals` | Learner goals. |
| `agent_plans` | Plan versions; one active per learner. |
| `agent_plan_tasks` | Dated tasks. The composite FK to the plan prevents cross-user tasks. |
| `agent_memory` | Structured preferences and temporary constraints, with dates. |
| `agent_actions` | Audit log, approvals, idempotency and undo. |
| `agent_notifications` | In-app notifications, deduplicated per learner. |
| `agent_jobs` | Durable queue and outbox: retries, backoff, dead-letter state and a visibility timeout. |
| `agent_usage_global`, `agent_usage_daily`, `agent_model_calls` | Budgets and metering. |

Browsers can only SELECT their own rows, with `agent_actions.undo` hidden. All writes are service-role through server code or `vf_agent_*` RPCs.

## Provider abstraction (`lib/ai`)

- `types.ts` is the contract: text, structured output, tools, capabilities, usage, typed errors, timeout and cancellation.
- `gemini.ts` uses REST with the API key in a header and maps thinking control and thought signatures.
- `mock.ts` is a scripted provider for tests and evaluation.
- `router.ts` covers model routing (`SKILLSTITCH_AI_MODEL`, `SKILLSTITCH_AI_ESCALATION_MODEL`), pricing (overridable through `SKILLSTITCH_AI_PRICING`), cost estimates and token estimates.
- `index.ts` holds the `getAiProvider()` factory (`SKILLSTITCH_AI_PROVIDER`).

## Extension points

- New providers implement `AiProvider` only.
- Future job-description analysis, opportunity monitoring and interview preparation fit in as:
  - a new job `kind`,
  - new read/write tools in the registry, each with its own schema and policy,
  - new context renderers.
- Institutional readiness would read the same plan and usage tables through staff-scoped RPCs. That is not built.
