import Link from "next/link";
import { LEGAL } from "@/lib/legal";

const billingPolicies = [
  { href: LEGAL.terms.href, label: LEGAL.terms.label },
  { href: LEGAL.refunds.href, label: "Cancellations and refunds" },
  { href: LEGAL.privacy.href, label: LEGAL.privacy.label },
  { href: LEGAL.contact.href, label: "Billing support" },
];

export function BillingPolicyLinks() {
  return (
    <nav aria-label="Billing policies and support">
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[13px] leading-6 text-muted">
        {billingPolicies.map(({ href, label }) => (
          <li key={href}><Link href={href} className="underline underline-offset-4 hover:text-forest">{label}</Link></li>
        ))}
      </ul>
    </nav>
  );
}
