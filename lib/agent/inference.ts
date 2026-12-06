import type { SupabaseClient } from "@supabase/supabase-js";
import { AiProviderError, emptyUsage, type AiGenerateRequest, type AiGenerateResult, type AiProvider, type AiUsage } from "../ai/types";
import { estimateCostMicros, estimateRequestTokens, type AiPurpose } from "../ai/router";

export type GuardedResult =
  | { ok: true; result: AiGenerateResult }
  | { ok: false; reason: "disabled" | "global_budget" | "user_budget" | "budget_unavailable" | "provider_error"; errorKind?: string };

type UsagePurpose = AiPurpose | "moderation";

/**
 * The only path from agent code to a model. Reserves a worst-case budget atomically before the call
 * and settles the actual usage afterwards, so concurrent requests cannot overspend.
 */
export async function guardedGenerate(
  admin: SupabaseClient,
  provider: AiProvider,
  userId: string | null,
  purpose: UsagePurpose,
  request: AiGenerateRequest,
  options: { retries?: 0 | 1 } = {},
): Promise<GuardedResult> {
  const estimate = estimateRequestTokens(request);
  const reservedTokens = Math.min(200000, Math.max(1, estimate.input + estimate.maxOutput));
  const reservedCost = Math.min(10_000_000, estimateCostMicros(request.model, { inputTokens: estimate.input, outputTokens: estimate.maxOutput, reasoningTokens: 0, cachedInputTokens: 0 }));

  const reservation = await admin.rpc("vf_agent_reserve_budget", { p_user_id: userId, p_tokens: reservedTokens, p_cost_micros: reservedCost })
    .abortSignal(AbortSignal.timeout(5000));
  if (reservation.error || !reservation.data || typeof reservation.data.allowed !== "boolean") return { ok: false, reason: "budget_unavailable" };
  if (!reservation.data.allowed) return { ok: false, reason: reservation.data.reason === "user_budget" || reservation.data.reason === "global_budget" ? reservation.data.reason : "disabled" };
  const day = String(reservation.data.day);

  let attempt = 0;
  let usage: AiUsage = emptyUsage();
  let latency = 0;
  let outcome: GuardedResult;
  for (;;) {
    const started = performance.now();
    try {
      const result = await provider.generate(request);
      usage = addUsage(usage, result.usage);
      latency += result.latencyMs;
      outcome = { ok: true, result };
      break;
    } catch (error) {
      latency += Math.round(performance.now() - started);
      const failure = error instanceof AiProviderError ? error : new AiProviderError("unavailable", "Unexpected provider failure");
      if (failure.usage) usage = addUsage(usage, failure.usage);
      if (failure.retryable && attempt < (options.retries ?? 0) && !request.signal?.aborted) {
        attempt += 1;
        await new Promise(resolve => setTimeout(resolve, 400 * attempt));
        continue;
      }
      outcome = { ok: false, reason: "provider_error", errorKind: failure.kind };
      break;
    }
  }

  const cost = estimateCostMicros(request.model, usage);
  const settle = await admin.rpc("vf_agent_settle_usage", {
    p_user_id: userId, p_day: day, p_reserved_tokens: reservedTokens, p_reserved_cost_micros: reservedCost,
    p_provider: provider.id, p_model: request.model, p_purpose: purpose,
    p_status: outcome.ok ? "ok" : "error", p_error_kind: outcome.ok ? null : outcome.errorKind ?? "unavailable",
    p_input_tokens: usage.inputTokens, p_output_tokens: usage.outputTokens, p_reasoning_tokens: usage.reasoningTokens,
    p_cached_tokens: usage.cachedInputTokens, p_cost_micros: cost, p_latency_ms: Math.round(latency), p_retries: attempt,
  }).abortSignal(AbortSignal.timeout(5000));
  if (settle.error) console.error(JSON.stringify({ event: "agent_usage_settle_failed", purpose }));
  return outcome;
}

function addUsage(a: AiUsage, b: AiUsage): AiUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    reasoningTokens: a.reasoningTokens + b.reasoningTokens,
    cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
  };
}
