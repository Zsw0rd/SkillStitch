"use client";
import Link from "next/link";
import { useWorkspaceLink } from "./useWorkspaceLink";

const SIGNED_OUT = [
  { href: "/auth/signup", label: "Create an account" },
  { href: "/auth/login", label: "Log in" },
  { href: "/auth/admin-login", label: "Staff sign-in" },
];

/** Footer account links: sign-in options for visitors, the workspace for signed-in accounts. */
export function PublicFooterAccount() {
  const workspace = useWorkspaceLink();
  const links = workspace.state === "in"
    ? [{ href: workspace.href, label: "Go to dashboard" }, { href: "/account", label: "Account settings" }]
    : SIGNED_OUT;
  return (
    <nav aria-label="Account">
      <h2>Account</h2>
      <ul style={workspace.state === "checking" ? { visibility: "hidden" } : undefined}>
        {links.map((link) => <li key={link.href}><Link href={link.href}>{link.label}</Link></li>)}
      </ul>
    </nav>
  );
}
