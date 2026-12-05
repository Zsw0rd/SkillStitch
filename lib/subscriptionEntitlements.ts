import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createAdminClient } from "./supabase/admin";
import { subscriptionScope } from "./subscriptionScope";

export type SubscriptionAccess = { enabled: boolean; tier: "free" | "pro" };
type SubscriptionUser = Pick<User, "id" | "email" | "email_confirmed_at">;
type ProFeatureAccess = "available" | "upgrade" | "unavailable";

const privateHeaders = { "Cache-Control": "private, no-store" };
const sageLimits = { free: 10, pro: 100 };

export class SubscriptionAccessUnavailable extends Error {
  constructor() {
    super("Could not check your plan. Please try again shortly.");
  }
}

function isDemoSession(client: unknown) {
  return Boolean((client as { __demoToken?: string })?.__demoToken);
}

/** Call only with the user verified by this server client. */
export async function getSubscriptionAccess(client: SupabaseClient, user: SubscriptionUser): Promise<SubscriptionAccess> {
  const { mode, enabled } = subscriptionScope(user);
  if (!enabled) return { enabled: false, tier: "free" };
  if (isDemoSession(client) || (mode !== "test" && mode !== "live")) return { enabled: true, tier: "free" };

  try {
    const { data, error } = await client.from("billing_subscriptions")
      .select("paid_through").eq("user_id", user.id).eq("mode", mode)
      .abortSignal(AbortSignal.timeout(5000)).maybeSingle();
    if (error) throw new SubscriptionAccessUnavailable();
    const expiresAt = typeof data?.paid_through === "string" ? Date.parse(data.paid_through) : NaN;
    return { enabled: true, tier: expiresAt > Date.now() ? "pro" : "free" };
  } catch {
    throw new SubscriptionAccessUnavailable();
  }
}

export function canUseProFeatures(client: unknown, access: SubscriptionAccess) {
  // Validated disposable sessions retain previews on their isolated demo data.
  return !access.enabled || access.tier === "pro" || isDemoSession(client);
}

export function isProAssessment(purpose: "daily" | "practice" | "course" | "skill", difficulty: number, skillId?: string) {
  if (purpose === "practice") return Boolean(skillId);
  return (purpose === "skill" || purpose === "course") && difficulty >= 3;
}

export async function getProFeatureAccess(client: SupabaseClient, user: SubscriptionUser): Promise<ProFeatureAccess> {
  try {
    const access = await getSubscriptionAccess(client, user);
    return canUseProFeatures(client, access) ? "available" : "upgrade";
  } catch (error) {
    if (error instanceof SubscriptionAccessUnavailable) return "unavailable";
    throw error;
  }
}

function subscriptionUnavailableResponse() {
  return Response.json({ error: "Could not check your plan. Please try again shortly.", code: "subscription_unavailable" }, {
    status: 503, headers: { ...privateHeaders, "Retry-After": "30" },
  });
}

export async function requireProAccess(client: SupabaseClient, user: SubscriptionUser): Promise<Response | null> {
  const access = await getProFeatureAccess(client, user);
  if (access === "available") return null;
  if (access === "unavailable") return subscriptionUnavailableResponse();
  return Response.json({ error: "This feature is available with SkillStitch Pro.", code: "pro_required", upgrade_url: "/pricing" }, {
    status: 403, headers: privateHeaders,
  });
}

export async function consumeSageBudget(client: SupabaseClient, user: SubscriptionUser): Promise<Response | null> {
  try {
    const access = await getSubscriptionAccess(client, user);
    if (!access.enabled || isDemoSession(client)) return null;
    const limit = sageLimits[access.tier];
    const { data, error } = await createAdminClient().rpc("vf_consume_sage_budget", { p_user_id: user.id, p_limit: limit })
      .abortSignal(AbortSignal.timeout(5000));
    if (error || typeof data !== "boolean") return subscriptionUnavailableResponse();
    if (data) return null;

    const now = new Date();
    const tomorrow = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const seconds = Math.max(1, Math.ceil((tomorrow - now.getTime()) / 1000));
    return Response.json({
      error: `You’ve used all ${limit} Sage messages for today. Your limit resets at midnight UTC.`,
      code: "sage_daily_limit", retry_after: seconds,
      ...(access.tier === "free" ? { upgrade_url: "/pricing" } : {}),
    }, { status: 429, headers: { ...privateHeaders, "Retry-After": String(seconds) } });
  } catch {
    return subscriptionUnavailableResponse();
  }
}
