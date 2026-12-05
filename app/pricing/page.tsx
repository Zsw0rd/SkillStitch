import type { Metadata } from "next";
import Link from "next/link";
import { Brand } from "@/components/Brand";
import { PricingClient } from "./pricing-client";
import "./pricing.css";

export const metadata: Metadata = {
  title: "Plans & pricing · SkillStitch",
  description: "Choose the SkillStitch plan that fits your learning journey.",
};

export default function PricingPage() {
  return (
    <main className="pricing-page">
      <nav className="pricing-nav" aria-label="Public navigation">
        <Brand href="/" />
        <div className="flex items-center gap-5 text-xs">
          <Link href="/">Home</Link>
          <Link href="/auth/login?next=%2Fpricing" className="font-semibold">Log in</Link>
        </div>
      </nav>
      <PricingClient />
      <footer className="pricing-footer"><span>© {new Date().getFullYear()} SkillStitch</span><Link href="/privacy">Privacy</Link></footer>
    </main>
  );
}
