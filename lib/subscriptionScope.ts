import { createHash } from "node:crypto";
import type { User } from "@supabase/supabase-js";

export function subscriptionScope(
  user: Pick<User, "email" | "email_confirmed_at">,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { enabled: boolean; mode: "test" | "live" | undefined } {
  const configured = env.RAZORPAY_SUBSCRIPTIONS_MODE?.trim();
  const mode = configured === "test" || configured === "live" ? configured : undefined;
  const enabled = env.SKILLSTITCH_SUBSCRIPTIONS_ENABLED === "true";
  const pilotHash = env.RAZORPAY_SUBSCRIPTIONS_TEST_LEARNER_HASH;
  if (!configured && env.RAZORPAY_SUBSCRIPTIONS_WEBHOOK_MODE === "test" && pilotHash && user.email && user.email_confirmed_at) {
    const learnerHash = createHash("sha256").update(user.email.trim().toLowerCase()).digest("hex");
    if (learnerHash === pilotHash) return { enabled: true, mode: "test" };
  }
  return { enabled, mode };
}
