import "./globals.css";
import type { Metadata, Viewport } from "next";
import { PRODUCTION_ORIGIN } from "@/lib/siteOrigin.mjs";
import { Toaster } from "@/components/toast/Toaster";
import { NavigationProgress } from "@/components/NavigationProgress";
import { DemoSession } from "@/components/DemoSession";
import { AssessmentDraftBoundary } from "@/components/AssessmentDraftBoundary";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  metadataBase: new URL(PRODUCTION_ORIGIN),
  title: LEGAL.name,
  verification: { google: "L2l1oZCdix5ernNGhxijKGVEFMMbKTZNTlCU4l52Alg" },
  description: "SkillStitch is an independently operated educational platform for skills assessment, practice and personalised learning plans.",
};

export const viewport: Viewport = {
  themeColor: "#f7f4ef",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <head>
        <link rel="preload" href="/fonts/manrope.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body>
        <NavigationProgress />
        <DemoSession />
        <AssessmentDraftBoundary />
        {children}
        <Toaster />
      </body>
    </html>
  );
}
