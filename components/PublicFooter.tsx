import Link from "next/link";
import { LEGAL, LEGAL_PAGES } from "@/lib/legal";
import { Brand } from "./Brand";

const columns = [
  { title: "Product", links: [
    { href: "/#journey", label: "How it works" },
    { href: "/#tools", label: "Tools" },
    { href: "/#sage", label: "Sage" },
    { href: "/pricing", label: "Pricing" },
  ] },
  { title: "Account", links: [
    { href: "/auth/signup", label: "Create an account" },
    { href: "/auth/login", label: "Log in" },
    { href: "/auth/admin-login", label: "Staff sign-in" },
  ] },
  { title: "Legal", links: LEGAL_PAGES.map(({ href, label }) => ({ href, label })) },
];

export function PublicFooter() {
  return (
    <footer className="public-footer">
      <div className="public-footer-inner">
        <div className="public-footer-brand">
          <Brand />
          <p>Skills assessment, practice and personalised learning plans for the role you want next.</p>
          <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>
        </div>
        {columns.map((column) => (
          <nav key={column.title} aria-label={column.title}>
            <h2>{column.title}</h2>
            <ul>
              {column.links.map((link) => <li key={link.href}><Link href={link.href}>{link.label}</Link></li>)}
            </ul>
          </nav>
        ))}
      </div>
      <div className="public-footer-base">
        <span>© {new Date().getFullYear()} {LEGAL.name}. {LEGAL.location}.</span>
        <span>Assessment results are learning evidence, not professional certification.</span>
      </div>
    </footer>
  );
}
