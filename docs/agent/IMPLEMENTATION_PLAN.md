# Sage agent implementation plan

## Beta readiness

1. Fix prompt sanitation and convert read-tool storage errors into failed tool results. Activate both regression tests, then run the focused agent suite, the full unit suite and the TypeScript check.
2. Evaluate the candidate Gemini models on the synthetic Sage dataset with a $0.50 spend cap. Record quality, latency and cost in `MODEL_EVALUATION.md` and use those results to confirm the default model.
3. Verify the disabled `/agent` experience in a local browser and record the outcome in [Test results](TEST_RESULTS.md).

## Controlled rollout

After an explicit release decision, apply the migration through the repository upgrade script, configure the runtime switches and budgets, and set the environment flags and cohort allow-list as needed. Configure the authenticated cron schedule before relying on background processing. Review Gemini's paid-tier terms and learner eligibility before enabling model calls. Follow [Security and privacy](SECURITY.md) and the [Handoff](HANDOFF.md) for rollout details.

Keep planning and job execution deterministic. Agent writes must follow tool policy and ownership checks, and stay within agent-owned state. See [Architecture](ARCHITECTURE.md) for the runtime and data boundaries.
