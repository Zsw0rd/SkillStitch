import Link from "next/link";
import { LEGAL } from "@/lib/legal";

export function TermsFields() {
  return (
    <fieldset className="space-y-3 rounded-xl border border-line bg-paper-soft/60 p-4 text-sm leading-6 text-ink">
      <legend className="px-1 font-semibold">Eligibility and terms</legend>
      <input type="hidden" name="terms_version" value={LEGAL.terms.version} />
      <label className="flex items-start gap-3">
        <input type="checkbox" name="age_18_confirmed" value="yes" required className="mt-1.5 h-[18px] w-[18px] shrink-0 accent-forest" />
        <span>I confirm that I am {LEGAL.minimumAge} or older.</span>
      </label>
      <label className="flex items-start gap-3">
        <input type="checkbox" name="terms_accepted" value="yes" required className="mt-1.5 h-[18px] w-[18px] shrink-0 accent-forest" />
        <span>I accept the <Link href={LEGAL.terms.href} target="_blank" rel="noopener" className="text-forest underline underline-offset-4">Terms and Conditions</Link>.</span>
      </label>
      <p className="text-[13px] text-muted">Read the <Link href={LEGAL.privacy.href} target="_blank" rel="noopener" className="text-forest underline underline-offset-4">Privacy Policy</Link> to understand how SkillStitch uses your information.</p>
    </fieldset>
  );
}
