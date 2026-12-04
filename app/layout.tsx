import "./globals.css";
import type { Metadata } from "next";
import { PRODUCTION_ORIGIN } from "@/lib/siteOrigin.mjs";
import { Toaster } from "@/components/toast/Toaster";
import { DemoSession } from "@/components/DemoSession";
import { AssessmentDraftBoundary } from "@/components/AssessmentDraftBoundary";

export const metadata: Metadata = {
  metadataBase: new URL(PRODUCTION_ORIGIN),
  title: "SkillStitch",
  verification: { google: "L2l1oZCdix5ernNGhxijKGVEFMMbKTZNTlCU4l52Alg" },
  description: "AI-Powered Skill Gap Identifier",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body>
        <DemoSession />
        <AssessmentDraftBoundary />
        {children}
        <Toaster />
      </body>
    </html>
  );
}
