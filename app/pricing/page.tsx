import type { Metadata } from "next";
import { PublicNav } from "@/components/PublicNav";
import { PublicFooter } from "@/components/PublicFooter";
import { billingConfiguration } from "@/lib/subscriptionBillingServer";
import { PricingClient } from "./pricing-client";
import "./pricing.css";

export const metadata: Metadata = {
  title: "Plans & pricing · SkillStitch",
  description: "Choose the SkillStitch plan that fits your learning journey.",
  alternates: { canonical: "/pricing" },
};

export const dynamic = "force-dynamic";

export default function PricingPage() {
  const { checkoutEnabled, mode } = billingConfiguration();
  return (
    <div className="public-shell">
      <PublicNav loginNext="/pricing" />
      <main id="main-content" className="public-wrap">
        <PricingClient publicCheckoutMode={checkoutEnabled ? mode : null} />
      </main>
      <PublicFooter />
    </div>
  );
}
