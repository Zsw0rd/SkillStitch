import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { operationBudget } from "@/lib/apiOperations";
import { sameOriginRequest } from "@/lib/auth/recovery";
import { readBoundedText } from "@/lib/requestBody";
import { agentAllowedForUser, agentFeatureEnabled, isDemoClient, loadRuntimeConfig, type RuntimeConfig } from "./config";

const headers = { "Cache-Control": "private, no-store" };
export const agentJson = (body: unknown, status = 200) => Response.json(body, { status, headers });

export type AgentRequest = { session: SupabaseClient; admin: SupabaseClient; user: User; runtime: RuntimeConfig };

/** Identity comes only from the verified session. Mutations also require a same-origin request and the agent operation budget. */
export async function agentRequest(request: Request, options: { mutation: boolean }): Promise<AgentRequest | Response> {
  if (options.mutation && !sameOriginRequest(request)) return agentJson({ error: "Invalid origin" }, 403);
  if (!agentFeatureEnabled()) return agentJson({ error: "Sage agent is not available yet.", code: "agent_unavailable" }, 404);
  const session = await createClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return agentJson({ error: "unauthorized" }, 401);
  if (isDemoClient(session) || user.is_anonymous) return agentJson({ error: "Sage agent requires a registered learner account.", code: "agent_unavailable" }, 403);
  if (!agentAllowedForUser(user.id)) return agentJson({ error: "Sage agent is not available for this account yet.", code: "agent_unavailable" }, 404);
  if (options.mutation) {
    const limited = await operationBudget(session, user.id, "agent");
    if (limited) return limited;
  }
  let admin: SupabaseClient;
  try { admin = createAdminClient(); } catch { return agentJson({ error: "Sage agent is temporarily unavailable." }, 503); }
  const runtime = await loadRuntimeConfig(admin);
  if (!runtime) return agentJson({ error: "Sage agent is temporarily unavailable." }, 503);
  if (!runtime.enabled) return agentJson({ error: "Sage agent is paused for maintenance. Your plan is safe.", code: "agent_paused_globally" }, 503);
  return { session: session as unknown as SupabaseClient, admin, user, runtime };
}

export async function readJson(request: Request, maxBytes = 8192): Promise<unknown> {
  try { return JSON.parse(await readBoundedText(request, maxBytes)); } catch { return null; }
}
