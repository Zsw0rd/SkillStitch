import Link from "next/link";
import { LEGAL, LEGAL_PAGES } from "@/lib/legal";
import { Brand } from "./Brand";
import { PublicFooterAccount } from "./PublicFooterAccount";

const columns = [
  { title: "Product", links: [
    { href: "/#journey", label: "How it works" },
    { href: "/#tools", label: "Tools" },
    { href: "/#sage", label: "Sage" },
    { href: "/pricing", label: "Pricing" },
  ] },
  { title: "Legal", links: LEGAL_PAGES.map(({ href, label }) => ({ href, label })) },
];

function FooterColumn({ title, links }: (typeof columns)[number]) {
  return (
    <nav aria-label={title}>
      <h2>{title}</h2>
      <ul>
        {links.map((link) => <li key={link.href}><Link href={link.href}>{link.label}</Link></li>)}
      </ul>
    </nav>
  );
}

export function PublicFooter() {
  return (
    <footer className="public-footer">
      <div className="public-footer-inner">
        <div className="public-footer-brand">
          <Brand />
          <p>Skills assessment, practice and personalised learning plans for the role you want next.</p>
          <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>
        </div>
        <FooterColumn {...columns[0]} />
        <PublicFooterAccount />
        <FooterColumn {...columns[1]} />
      </div>
      <div className="public-footer-base">
        <span>© {new Date().getFullYear()} {LEGAL.name}. {LEGAL.location}.</span>
        <span>Assessment results are learning evidence, not professional certification.</span>
      </div>
    </footer>
  );
}
