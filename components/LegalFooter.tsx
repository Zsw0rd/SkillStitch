import Link from "next/link";
import { LEGAL, LEGAL_PAGES } from "@/lib/legal";

export function LegalFooter({ className = "" }: { className?: string }) {
  return (
    <footer className={`legal-footer ${className}`}>
      <span>© {LEGAL.name}</span>
      <nav aria-label="Legal">
        <ul>
          {LEGAL_PAGES.map(({ href, label }) => (
            <li key={href}>
              <Link href={href}>{label}</Link>
            </li>
          ))}
        </ul>
      </nav>
    </footer>
  );
}
