"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { Brand } from "./Brand";
import { useWorkspaceLink } from "./useWorkspaceLink";
import "./public-site.css";

const links = [
  { href: "/#journey", label: "How it works" },
  { href: "/#tools", label: "Tools" },
  { href: "/#sage", label: "Sage" },
  { href: "/pricing", label: "Pricing" },
];

/** Shared navigation for public pages (landing, pricing, legal, contact). */
export function PublicNav({ loginNext }: { loginNext?: string }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [open]);
  const workspace = useWorkspaceLink();
  const login = loginNext ? `/auth/login?next=${encodeURIComponent(loginNext)}` : "/auth/login";
  return (
    <header className="public-nav" data-open={open}>
      <div className="public-nav-inner">
        <Brand />
        <nav aria-label="Public navigation" className="public-nav-links">
          {links.map((link) => (
            <Link key={link.href} href={link.href} aria-current={pathname === link.href ? "page" : undefined}>
              {link.label}
            </Link>
          ))}
        </nav>
        <div className="public-nav-actions">
          {workspace.state === "in" ? (
            <Link href={workspace.href} className="primary-link !min-h-10 !px-4 !text-[13px]">Go to dashboard</Link>
          ) : (
            <span className="contents" style={workspace.state === "checking" ? { visibility: "hidden" } : undefined}>
              <Link href={login} className="public-nav-login" tabIndex={workspace.state === "checking" ? -1 : undefined}>Log in</Link>
              <Link href="/auth/signup" className="primary-link !min-h-10 !px-4 !text-[13px]" tabIndex={workspace.state === "checking" ? -1 : undefined}>Get started</Link>
            </span>
          )}
          <button type="button" className="public-nav-toggle" aria-expanded={open} aria-controls="public-menu"
            aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen((value) => !value)}>
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>
      <nav id="public-menu" aria-label="Public navigation" className="public-nav-menu" hidden={!open}>
        {links.map((link) => <Link key={link.href} href={link.href} onClick={() => setOpen(false)}>{link.label}</Link>)}
        {workspace.state === "in" ? (
          <Link href={workspace.href} onClick={() => setOpen(false)}>Go to dashboard</Link>
        ) : workspace.state === "out" ? (
          <>
            <Link href={login} onClick={() => setOpen(false)}>Log in</Link>
            <Link href="/auth/admin-login" onClick={() => setOpen(false)}>Staff sign-in</Link>
          </>
        ) : null}
      </nav>
    </header>
  );
}
