"use client";
import { useLayoutEffect, useState } from "react";

/** "out": show sign-in links. "checking": a session cookie exists, so hold the links back. */
export type WorkspaceLink = { state: "out" } | { state: "checking" } | { state: "in"; href: string };

const SESSION_COOKIE = /(?:^|;\s*)sb-[^=]+-auth-token(?:\.\d+)?=/;
let lookup: Promise<WorkspaceLink> | null = null;

function resolveWorkspace() {
  lookup ??= fetch("/api/account/workspace", { credentials: "same-origin", cache: "no-store" })
    .then((response) => (response.ok ? response.json() : { signedIn: false }))
    .then((body): WorkspaceLink => (body?.signedIn && typeof body.href === "string" ? { state: "in", href: body.href } : { state: "out" }))
    .catch((): WorkspaceLink => ({ state: "out" }));
  return lookup;
}

/**
 * Public pages are static, so they render signed-out links first. Visitors
 * without a session cookie never make a request; signed-in visitors get a
 * link to their own workspace (learner, mentor or admin).
 */
export function useWorkspaceLink(): WorkspaceLink {
  const [link, setLink] = useState<WorkspaceLink>({ state: "out" });
  useLayoutEffect(() => {
    if (!SESSION_COOKIE.test(document.cookie)) return;
    let live = true;
    setLink({ state: "checking" });
    resolveWorkspace().then((value) => live && setLink(value));
    return () => { live = false; };
  }, []);
  return link;
}
