import type { SupabaseClient, User } from "@supabase/supabase-js";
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
