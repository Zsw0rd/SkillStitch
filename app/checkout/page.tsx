import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/AppShell";
import { createAuthServerClient } from "@/lib/supabase/server";
import { CheckoutClient } from "./ui";

export const metadata = { title: "Test checkout · SkillStitch" };
export const dynamic = "force-dynamic";

export default async function CheckoutPage() {
  const client = await createAuthServerClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) redirect("/auth/login?next=/checkout");

  const anonymous = user.is_anonymous || user.app_metadata?.provider === "anonymous";
  if (anonymous) {
    return (
      <AppShell displayName={user.email || "User"}>
        <section className="mx-auto max-w-2xl py-4" aria-labelledby="checkout-title">
          <p className="eyebrow mb-3">Razorpay test mode</p>
          <h1 id="checkout-title" className="page-title">Test checkout unavailable.</h1>
          <p className="page-description">
            Anonymous sessions cannot create payment orders. Sign out, then sign in with a personal SkillStitch account to use this test checkout.
          </p>
          <form action="/auth/logout" method="post" className="mt-6">
            <Button type="submit">Sign out</Button>
          </form>
        </section>
      </AppShell>
    );
  }

  const keyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID?.trim() ?? "";
  const testKeyId = keyId.startsWith("rzp_test_") && keyId === process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim() ? keyId : "";

  return (
    <AppShell displayName={user.user_metadata?.full_name || user.email || "User"}>
      <CheckoutClient keyId={testKeyId} />
    </AppShell>
  );
}
