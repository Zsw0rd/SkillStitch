"use client";

import { LoaderCircle } from "lucide-react";
import { usePathname } from "next/navigation";
import { learnerPageTitle } from "@/components/WorkspaceShell";

export default function LearnerLoading() {
  return (
    <p role="status" className="workspace-route-status mx-auto flex max-w-6xl items-center gap-2 text-sm text-muted">
      <LoaderCircle size={16} className="motion-safe:animate-spin" aria-hidden="true" />
      Opening {learnerPageTitle(usePathname())}…
    </p>
  );
}
