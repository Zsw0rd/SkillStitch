"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

/**
 * A thin top bar that appears the moment an internal link is clicked and
 * completes when the new route renders, so slow server pages never feel frozen.
 */
function Progress() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const timer = useRef<number>();

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a");
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, location.href);
      if (url.origin !== location.origin) return;
      if (url.pathname === location.pathname && url.search === location.search) return;
      window.clearTimeout(timer.current);
      setState("loading");
      // Never leave the bar stuck if a navigation is cancelled or fails.
      timer.current = window.setTimeout(() => setState("idle"), 15000);
    }
    // Capture phase: Next.js <Link> calls preventDefault during bubbling.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => {
    setState((current) => (current === "loading" ? "done" : current));
    timer.current = window.setTimeout(() => setState("idle"), 350);
    return () => window.clearTimeout(timer.current);
  }, [pathname, search]);

  return <div aria-hidden="true" className="nav-progress" data-state={state} />;
}

export function NavigationProgress() {
  return (
    <Suspense fallback={null}>
      <Progress />
    </Suspense>
  );
}
