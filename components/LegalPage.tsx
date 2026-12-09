import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { PublicNav } from "@/components/PublicNav";
import { PublicFooter } from "@/components/PublicFooter";
import { LEGAL, LEGAL_PAGES } from "@/lib/legal";
import "./legal.css";

type Policy = (typeof LEGAL_PAGES)[number];
type Section = { id: string; title: string; content: ReactNode };

const linkClass = "font-semibold text-forest underline underline-offset-4 hover:text-moss";
const effectiveDate = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "long",
  timeZone: "UTC",
}).format(new Date(LEGAL.effectiveDate));

export function legalMetadata(policy: Policy): Metadata {
  const title = `${policy.title} · ${LEGAL.name}`;
  const url = new URL(policy.href, LEGAL.website).href;
  return {
    title,
    description: policy.description,
    alternates: { canonical: url },
    openGraph: { title, description: policy.description, url, type: "website" },
  };
}

export function LegalLink({ href, children }: { href: string; children: ReactNode }) {
  return href.startsWith("/") || href.startsWith("#") ? (
    <Link className={linkClass} href={href}>{children}</Link>
  ) : (
    <a className={linkClass} href={href}>{children}</a>
  );
}

export function LegalEmail() {
  return <LegalLink href={`mailto:${LEGAL.email}`}>{LEGAL.email}</LegalLink>;
}

export function LegalPage({ policy, intro, sections }: {
  policy: Policy;
  intro: ReactNode;
  sections: readonly Section[];
}) {
  return (
    <div className="public-shell">
      <a href="#policy-content" className="skip-link">Skip to policy</a>
      <PublicNav />
      <div className="public-wrap legal-page">
        <nav aria-label="Legal pages" className="legal-tabs">
          <ul>
            {LEGAL_PAGES.map((item) => (
              <li key={item.href}>
                <Link href={item.href} aria-current={policy.href === item.href ? "page" : undefined}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <main id="policy-content" tabIndex={-1} className="legal-main">
          <header className="legal-head">
            <h1>{policy.title}</h1>
            <p className="legal-meta">
              Effective <time dateTime={LEGAL.effectiveDate}>{effectiveDate}</time>
              <span aria-hidden="true"> · </span><span className="sr-only">. </span>Version {policy.version}
            </p>
            <div className="legal-intro">{intro}</div>
          </header>
          <div className="legal-body">
            {sections.length > 2 && (
              <nav aria-label="On this page" className="legal-toc">
                <p>On this page</p>
                <ol>
                  {sections.map((section) => (
                    <li key={section.id}><a href={`#${section.id}`}>{section.title}</a></li>
                  ))}
                </ol>
              </nav>
            )}
            <div className="legal-sections">
              {sections.map(({ id, title, content }) => (
                <section key={id} aria-labelledby={id}>
                  <h2 id={id}>{title}</h2>
                  <div className="legal-prose">{content}</div>
                </section>
              ))}
            </div>
          </div>
        </main>
      </div>
      <PublicFooter />
    </div>
  );
}
