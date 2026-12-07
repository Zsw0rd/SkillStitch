import { redirect } from "next/navigation";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createAuthServerClient } from "@/lib/supabase/server";
import { getSubscriptionAccess, SubscriptionAccessUnavailable } from "@/lib/subscriptionEntitlements";

export async function getProWorkspaceAccess(client: SupabaseClient, user: User) {
  if (user.is_anonymous) return { allowed: false, unavailable: false };

  try {
    const access = await getSubscriptionAccess(client, user);
    return { allowed: access.enabled && access.tier === "pro", unavailable: !access.enabled };
  } catch (error) {
    if (!(error instanceof SubscriptionAccessUnavailable)) throw error;
    return { allowed: false, unavailable: true };
  }
}

export async function loadProWorkspace(path: string) {
  const client = await createAuthServerClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) redirect(`/auth/login?next=${encodeURIComponent(path)}`);
  const displayName = user.user_metadata?.full_name || user.email || "Learner";
  return { client, user, displayName, ...await getProWorkspaceAccess(client, user) };
}
