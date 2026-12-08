# Sage agent handoff

Resume from this file. Do not reconstruct context from the full chat. Source of truth: current code + this document. Architecture and security notes live in `ARCHITECTURE.md`, `DECISIONS.md`, `SECURITY.md`, `KNOWN_ISSUES.md`.

**Feature flags default OFF.** The hosted deterministic beta is live for the approved cohort. Both Sage model switches remain off.

## December 7 hosted follow-up

- The first scheduled Vercel cron returned HTTP 200 at 09:47:41 IST. Read-only Supabase checks found that two daily checks and two weekly summaries completed seconds later. The queue had ten completed jobs and no queued, running or dead jobs. [Scheduled production cron](TEST_RESULTS.md#december-7-scheduled-production-cron)
- Google AI Studio showed the SkillStitch project on the Free tier. The masked key listed for that project matched the production Vercel key's suffix. Paid billing and cohort eligibility remain open before model-enabled expansion. [Model access check](TEST_RESULTS.md#december-7-model-access-check)
- Rehearsed the chat privacy migration upgrade on disposable PostgreSQL 17. The release CLI applied only the pending chat migration and verified the checksum ledger. [Local chat privacy checks](TEST_RESULTS.md#local-chat-privacy-follow-up)
- After release approval, applied and verified the production chat privacy migration. PR #22 merged as `fa58d50` with a tree identical to the tested head `aa49418`. Vercel deployed it to the primary domain, and hosted Sage and mentor chat smoke checks passed. [Chat privacy release checks](TEST_RESULTS.md#december-7-chat-privacy-release)

## Local chat and planner hardening

- The application and append-only migration on `codex/sage-chat-hardening` keep Sage history with the learner while preserving administrator moderation and normal assigned mentor access to human chats. New assistant replies for signed-in learners are saved through the service-role writer, and the legacy Gemini calls use header credentials. The demo database endpoint leaves message creation and edits to server APIs. [Security and privacy](SECURITY.md)
- Sage resolves the learner's local day after loading the plan. The daily worker leaves a fresh one-day plan in place until the next local day. Existing proposal holds and planner defaults remain in force. [Hardening checks](TEST_RESULTS.md#local-chat-and-planner-hardening)

## December 6 continuation

- Fixed the two regressions below and activated their tests. Also removed duplicate screen-reader announcements from the Control Centre by reusing the shared toast live region.
- Required learner approval for model-proposed writes after the benchmark surfaced unintended mutation requests. [Model evaluation](MODEL_EVALUATION.md)
- Re-ran the unit suite, TypeScript, and disposable PostgreSQL 17 harness. Checked the flag-off route in Chromium, verified keyboard activation with fixture responses, and exercised all eight account-export projections as an authenticated learner in PostgreSQL. [Test results](TEST_RESULTS.md)
- Recorded [Implementation plan](IMPLEMENTATION_PLAN.md), [Implementation progress](IMPLEMENTATION_PROGRESS.md) and [Model evaluation](MODEL_EVALUATION.md). Selected `gemini-3.1-flash-lite` as the default after it passed 35 of 40 live cases. Gemini 2.5 Flash-Lite returned HTTP 404 on the evaluation project.
- Added the approval-hold notice, aligned worker expiry with the approval API, and made the database pause stop new worker claims. [Controlled beta rollout](BETA_ROLLOUT.md)
- Verified the enabled deterministic flow against local Supabase in Chromium, including cohort access, evidence-driven approval behind newer activity, export, and global pause. [Test results](TEST_RESULTS.md)
- The controlled deterministic beta is live for two synthetic learners and the owner's confirmed account. PR #21 merged as `828e4d1`. The verified TLS connection and encrypted PostgreSQL backup preceded the hosted migration. Vercel deploy `dpl_3QknKiWkcaT9DSnHRQVSu12PY76A` served the initial beta at the primary domain. Both model switch layers are off. An additional synthetic account verified the exclusion gate. [Released PR](https://github.com/Zsw0rd/SkillStitch/pull/21) · [Test results](TEST_RESULTS.md)
- The hosted follow-up covered deterministic chat, pause and undo, and notification ownership with the two enrolled synthetic learners. The queue had six completed jobs and the Sage model-call ledger remained empty. [Hosted test results](TEST_RESULTS.md#hosted-deterministic-beta-verification)
- The local follow-up added Sage chat checks for conversation owner and type to keep human mentor threads out of Sage. An append-only migration made conversation type immutable after creation. [Local chat privacy checks](TEST_RESULTS.md#local-chat-privacy-follow-up)

---

## December 5 implementation

### Stage 0 — Audit
Three explore audits of Sage/Gemini, Supabase/auth/export/tests, and learning domain. Key findings baked into design:
- Gemini used only in `app/api/chat/send/route.ts` (plus moderation); model id hardcoded; no token metering; history took oldest 20 messages.
- No queue/outbox/notifications; migrations are 14-digit timestamped, registered in `supabase/migration-manifest.json`.
- Reuse `rankLearningSkills` / `getLearningContext`; scores 0–100 with `null` = unknown; grading only via `vf_commit_assessment` (agent must never write score/XP tables).

### Stage 1 — AI provider abstraction
| File | Role |
|---|---|
| `lib/ai/types.ts` | Contract (text, tools, structured output, usage, errors, timeout/cancel) |
| `lib/ai/gemini.ts` | Gemini REST; key in `x-goog-api-key` header only; schema/tools/thinking mapping |
| `lib/ai/mock.ts` | Scripted test provider |
| `lib/ai/router.ts` | Model routing, pricing, cost/token estimates |
| `lib/ai/index.ts` | `getAiProvider()` |
| `tests/ai-provider.test.ts` | **32/32 pass** |

The initial default was `gemini-2.5-flash-lite`. See the December 6 continuation for the current default and [Model evaluation](MODEL_EVALUATION.md) for the comparison.

### Stage 2 — Database + permissions
| File | Role |
|---|---|
| `supabase/migrations/20261205140000_sage_agent.sql` | Tables, RLS, outbox triggers, job claim/finish, plan replace, budgets, prune, `agent` op on `vf_consume_operation_budget` |
| `supabase/tests/sage_agent.sql` | Privileges, RLS, outbox, plans, jobs, budgets, sweep |
| `scripts/test-database.py` | Registers sage_agent tests + concurrency (claim/budget/replace_plan) |
| `lib/account.ts` | Export includes agent tables; tolerates missing `agent_*` tables |
| `lib/apiOperations.ts` | `LearningOperation` includes `"agent"` |

**Verified:** full `test-database.py` harness green on disposable Postgres 17 (migration applied twice; sequence revoke + carried-task/plan ownership + closed_tasks count fixed after review).

Tables: `agent_runtime_config`, `agent_profiles`, `agent_goals`, `agent_plans`, `agent_plan_tasks`, `agent_memory`, `agent_actions`, `agent_notifications`, `agent_jobs`, `agent_usage_*`, `agent_model_calls`.

### Stage 3 — Deterministic planner
| File | Role |
|---|---|
| `lib/agent/plannerTypes.ts` | Contract |
| `lib/agent/planner.ts` | Pure scheduling (no I/O, no LLM) |
| `tests/agent-planner.test.ts` | **25/25 pass** |

Unknown ≠ low; missed tasks cap at `maxReschedules`; capacity/`maxTasksPerDay` enforced; prerequisites dated correctly.

### Stages 4–7 — Orchestration, tools, jobs, chat
| File | Role |
|---|---|
| `lib/agent/config.ts` | Feature flags, beta allow-list, limits |
| `lib/agent/http.ts` | Auth / same-origin / demo exclusion / runtime gate |
| `lib/agent/inference.ts` | `guardedGenerate` (reserve → call → settle) |
| `lib/agent/store.ts` | Profile/plan load, planner input assembly, `generatePlan` / `restorePlan` |
| `lib/agent/tools.ts` | Registry, policy, execute / decide / undo + idempotency |
| `lib/agent/orchestrator.ts` | Deterministic intents, context/refs, one model call max |
| `lib/agent/worker.ts` | Job processing (deterministic; no LLM) |
| `app/api/agent/state|control|actions|notifications|cron/route.ts` | HTTP surface |
| `app/api/chat/send/route.ts` | Agent path when flags on; else legacy Sage (history fix: latest 20) |

### Stage 8 — UI
| File | Role |
|---|---|
| `app/agent/page.tsx`, `app/agent/ui.tsx` | Control Centre |
| `components/WorkspaceShell.tsx` | Nav: "Sage agent" |
| `lib/auth/navigation.ts` | `/agent` protected |
| `app/mentor-chat/ui.tsx` | Action chips (executed / approval / fail) |

### Tests / eval (this run)
| Suite | Result |
|---|---|
| `npm test` (unit) | **254/254 pass** (before agent-core was finished; re-run after accepting agent-core) |
| `tests/agent-core.test.ts` | **50 pass, 2 todo bugs** (see below) |
| `tests/sage-eval-dataset.test.ts` | **8/8 pass** |
| Mock eval CLI | Runs; 40 synthetic cases |
| Live Gemini benchmark | **Not run** (worker hit usage limit mid-task; harness left on disk) |

### Docs written
- `docs/agent/ARCHITECTURE.md`
- `docs/agent/DECISIONS.md`
- `docs/agent/SECURITY.md`
- `docs/agent/KNOWN_ISSUES.md`
- `docs/agent/HANDOFF.md` (this file)

### Env (`.env.example`)
```
SKILLSTITCH_AGENT_ENABLED=false
SKILLSTITCH_AGENT_LLM_ENABLED=false
SKILLSTITCH_AGENT_BETA_USERS=
SKILLSTITCH_AI_PROVIDER=gemini
SKILLSTITCH_AI_MODEL=gemini-3.1-flash-lite
SKILLSTITCH_AI_ESCALATION_MODEL=gemini-3-flash-preview
SKILLSTITCH_AI_PRICING=
CRON_SECRET=
```

---

## Regressions fixed on December 6

Originally recorded as `todo` tests in `tests/agent-core.test.ts`. Both now run as regressions.

1. **Prompt sanitation.** `lib/agent/orchestrator.ts` now removes DEL (`\u007f`), C1 controls (`\u0080-\u009f`), and Unicode line separators U+2028 and U+2029 from context labels.

2. **Read-tool errors.** `executeTool` returns a failed tool result when plan reads throw, so an `AgentStoreError` no longer rejects the chat turn.

---

## Controlled beta

### Remaining checks

- The chat and planner hardening changes are local. Coordinate the matching application and database release. The migration requires the server-side reply writer, and the current chat route saves replies with authenticated permissions. Use the existing learning maintenance switch to pause chat sends during cutover, verify the new migration ledger and deploy the matching app before resuming. [Database releases](../DATABASE_RELEASES.md)
- Before any model-enabled expansion, verify paid-tier billing and cohort age and use eligibility under Gemini's terms. [Security and privacy](SECURITY.md)

### Should-do / polish

- Collect learner feedback and outcome evidence before changing planner weights or autonomy defaults. [Known issues](KNOWN_ISSUES.md)
- Planner: carried assess drop / review lane caps documented as intentional deviations in the planner worker report — leave unless product disagrees.

### Out of MVP (do not expand unless required)
External job applications, unrestricted browsing, browser automation, multi-agent production runtime, extra LLM hosting, model training, payments, institutional features.

---

## How to verify quickly

```powershell
# Unit tests (includes ai-provider, planner; add agent-core if not already picked up)
npm test
node --import tsx --test tests/agent-core.test.ts
node --import tsx --test tests/sage-eval-dataset.test.ts

# DB (Docker Desktop must be running)
docker run -d --name ss-agent-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=voidfill_test -p 55432:5432 postgres:17
# wait until ready, then:
$env:DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:55432/voidfill_test"
python scripts/test-database.py --allow-test-database
docker rm -f ss-agent-pg

# Typecheck agent surfaces
npx tsc --noEmit -p tsconfig.json
```

---

## Development workflow notes (this run)

- Primary agent: architecture, migration, tools, orchestrator, worker, APIs, chat integration, security fixes, docs.
- Delegated (Sonnet): audit explore ×3; AI provider; planner; DB tests; Control Centre UI; agent-core tests; eval harness (partial — usage limit aborted the worker after files were mostly written).
- Do not pass `GEMINI_API_KEY` or `.env` contents to subagents. Live eval should be run by the primary agent or the human operator.

## Important invariants (do not break)

- Agent never writes scores, XP, attempt tables, `roadmap_courses.completed`, or other learners' data.
- Model proposes; `toolPolicy` + zod + ownership RPCs decide.
- Routine planning/jobs work with LLM disabled.
- Feature remains off until `SKILLSTITCH_AGENT_ENABLED=true` **and** `agent_runtime_config.enabled`.
