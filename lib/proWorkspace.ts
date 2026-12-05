import { redirect } from "next/navigation";
import { createAuthServerClient } from "@/lib/supabase/server";
import { getSubscriptionAccess, SubscriptionAccessUnavailable } from "@/lib/subscriptionEntitlements";

export async function loadProWorkspace(path: string) {
  const client = await createAuthServerClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) redirect(`/auth/login?next=${encodeURIComponent(path)}`);
  const displayName = user.user_metadata?.full_name || user.email || "Learner";
  if (user.is_anonymous) return { client, user, displayName, allowed: false, unavailable: false };

  try {
    const access = await getSubscriptionAccess(client, user);
    return { client, user, displayName, allowed: access.enabled && access.tier === "pro", unavailable: !access.enabled };
  } catch (error) {
    if (!(error instanceof SubscriptionAccessUnavailable)) throw error;
    return { client, user, displayName, allowed: false, unavailable: true };
  }
}
