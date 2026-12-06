import { z } from "zod";
import type { AiGenerateRequest, AiUsage } from "./types";

export type AiPurpose = "chat" | "tool" | "summary" | "escalation" | "evaluation";
export type ModelPricing = { inputPerMTok: number; outputPerMTok: number; cachedInputPerMTok: number };

type Env = Record<string, string | undefined>;

const MODEL_ID = /^[a-z0-9][a-z0-9.\-]{1,62}$/;
const DEFAULT_MODEL = "gemini-3.1-flash-lite";
const DEFAULT_ESCALATION_MODEL = "gemini-3-flash-preview";
const FALLBACK_PRICING: ModelPricing = { inputPerMTok: 2, outputPerMTok: 12, cachedInputPerMTok: 0.2 };

// USD per million tokens, paid tier, verified 2026-12-05 from ai.google.dev/gemini-api/docs/pricing.
export const DEFAULT_PRICING: Record<string, ModelPricing> = {
  "gemini-2.5-flash-lite": { inputPerMTok: 0.1, outputPerMTok: 0.4, cachedInputPerMTok: 0.01 },
  "gemini-3.1-flash-lite": { inputPerMTok: 0.25, outputPerMTok: 1.5, cachedInputPerMTok: 0.025 },
  "gemini-3.5-flash-lite": { inputPerMTok: 0.3, outputPerMTok: 2.5, cachedInputPerMTok: 0.03 },
  "gemini-3-flash-preview": { inputPerMTok: 0.5, outputPerMTok: 3, cachedInputPerMTok: 0.05 },
  "gemini-3.8-flash": { inputPerMTok: 0.75, outputPerMTok: 3.75, cachedInputPerMTok: 0.075 },
  mock: { inputPerMTok: 0, outputPerMTok: 0, cachedInputPerMTok: 0 },
};

const price = z.number().positive().max(1000);
const pricingSchema = z.object({ inputPerMTok: price, outputPerMTok: price, cachedInputPerMTok: price });

export function resolveModel(purpose: AiPurpose, env: Env = process.env): string {
  const fallback = purpose === "escalation" ? DEFAULT_ESCALATION_MODEL : DEFAULT_MODEL;
  const configured = purpose === "escalation" ? env.SKILLSTITCH_AI_ESCALATION_MODEL : env.SKILLSTITCH_AI_MODEL;
  return configured && MODEL_ID.test(configured) ? configured : fallback;
}

function pricingOverrides(env: Env): Array<[string, ModelPricing]> {
  const raw = env.SKILLSTITCH_AI_PRICING;
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return [];
  const entries: Array<[string, ModelPricing]> = [];
  for (const [model, value] of Object.entries(parsed)) {
    const result = pricingSchema.safeParse(value);
    if (result.success) entries.push([model, result.data]);
  }
  return entries;
}

export function pricingFor(model: string, env: Env = process.env): ModelPricing {
  const table = Object.fromEntries([...Object.entries(DEFAULT_PRICING), ...pricingOverrides(env)]);
  return Object.hasOwn(table, model) ? table[model] : FALLBACK_PRICING;
}

export function estimateCostMicros(model: string, usage: AiUsage, env: Env = process.env): number {
  const rates = pricingFor(model, env);
  const cached = Math.min(Math.max(usage.cachedInputTokens, 0), usage.inputTokens);
  // $/MTok × tokens ÷ 1e6 gives USD; × 1e6 gives micro-USD, so the two scale factors cancel.
  const micros =
    (usage.inputTokens - cached) * rates.inputPerMTok +
    cached * rates.cachedInputPerMTok +
    (usage.outputTokens + usage.reasoningTokens) * rates.outputPerMTok;
  // The epsilon absorbs float noise so exact prices are not rounded up a whole micro-dollar.
  return Math.max(0, Math.ceil(micros - 1e-9));
}

export function estimateRequestTokens(
  req: Pick<AiGenerateRequest, "system" | "messages" | "tools" | "maxOutputTokens" | "reasoningBudgetTokens">,
): { input: number; maxOutput: number } {
  let chars = req.system.length;
  for (const message of req.messages) {
    if (message.role === "tool") chars += message.name.length + (JSON.stringify(message.result) ?? "").length;
    else {
      chars += message.text.length;
      if (message.role === "model") {
        for (const call of message.toolCalls ?? []) chars += call.name.length + (JSON.stringify(call.args) ?? "").length;
      }
    }
  }
  if (req.tools?.length) chars += JSON.stringify(req.tools).length;
  return { input: Math.ceil(chars / 4), maxOutput: req.maxOutputTokens + (req.reasoningBudgetTokens ?? 0) };
}
