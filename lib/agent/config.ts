import type { SupabaseClient } from "@supabase/supabase-js";

type Env = Record<string, string | undefined>;

/** Deploy-time switch. The database row `agent_runtime_config` is the runtime kill switch on top of this. */
export function agentFeatureEnabled(env: Env = process.env) {
  return env.SKILLSTITCH_AGENT_ENABLED === "true";
}

/** Gemini tool calling inside Sage chat. Deterministic planning works without it. */
export function agentLlmFeatureEnabled(env: Env = process.env) {
  return agentFeatureEnabled(env) && env.SKILLSTITCH_AGENT_LLM_ENABLED === "true";
}

/** Optional beta allow-list of auth user ids (comma separated). Empty means every signed-in learner. */
export function agentAllowedForUser(userId: string, env: Env = process.env) {
  const list = (env.SKILLSTITCH_AGENT_BETA_USERS ?? "").split(",").map(value => value.trim()).filter(Boolean);
  return list.length === 0 || list.includes(userId);
}

export function isDemoClient(client: unknown) {
  return Boolean((client as { __demoToken?: string } | null)?.__demoToken);
}

export type RuntimeConfig = {
  enabled: boolean;
  llm_enabled: boolean;
  user_daily_token_limit: number;
  user_daily_call_limit: number;
};

export async function loadRuntimeConfig(admin: SupabaseClient): Promise<RuntimeConfig | null> {
  const { data, error } = await admin.from("agent_runtime_config")
    .select("enabled,llm_enabled,user_daily_token_limit,user_daily_call_limit")
    .eq("id", true).abortSignal(AbortSignal.timeout(5000)).maybeSingle();
  if (error || !data) return null;
  return data as RuntimeConfig;
}

export const AGENT_LIMITS = {
  maxActiveGoals: 5,
  maxMemoryItems: 40,
  maxToolCallsPerTurn: 3,
  maxModelCallsPerTurn: 1,
  chatHistoryTurns: 6,
  chatHistoryChars: 4000,
  chatTimeoutMs: 20000,
  chatMaxOutputTokens: 700,
  approvalTtlHours: 72,
  jobBatchSize: 10,
  jobVisibilitySeconds: 120,
  inlineJobBudgetMs: 8000,
} as const;
