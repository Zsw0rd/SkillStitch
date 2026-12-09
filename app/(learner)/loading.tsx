"use client";

import { usePathname } from "next/navigation";
import { learnerPageTitle } from "@/components/WorkspaceShell";

export default function LearnerLoading() {
  const title = learnerPageTitle(usePathname());
  return (
    <div role="status" className="workspace-route-status mx-auto max-w-6xl">
      <div className="skeleton h-3 w-24" />
      <div className="skeleton mt-4 h-11 w-full max-w-md" />
      <div className="skeleton mt-4 h-4 w-full max-w-lg" />
      <div className="mt-10 grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="skeleton h-56 rounded-2xl" />
        <div className="space-y-4">
          <div className="skeleton h-5 w-2/3" />
          <div className="skeleton h-5 w-full" />
          <div className="skeleton h-5 w-5/6" />
          <div className="skeleton h-5 w-3/4" />
        </div>
      </div>
      <div className="skeleton mt-8 h-40 rounded-2xl" />
      <span className="sr-only">Opening {title}…</span>
    </div>
  );
}
