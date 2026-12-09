"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { LEGAL } from "@/lib/legal";
import { AI_NOTICE_VERSION, termsAcceptancePath } from "@/lib/legalAccount";

export function AiConsentControls({ initialConsent, available, termsAccepted }: {
  initialConsent: boolean | null;
  available: boolean;
  termsAccepted: boolean;
}) {
  const [consent, setConsent] = useState(initialConsent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function choose(granted: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/account/ai-consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: AI_NOTICE_VERSION, granted }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setConsent(result.granted);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="external-ai" className="scroll-mt-24" aria-labelledby="external-ai-heading">
      <h2 id="external-ai-heading" className="section-title border-b border-line pb-3">Optional external AI</h2>
      <p className="mt-4 max-w-prose text-sm leading-7 text-muted">Allow SkillStitch to send your Sage messages, recent AI chat history and selected learning or planning context to Google Gemini for replies. Gemini may also receive parts of an exchange for moderation. Keep personal and confidential details out of messages.</p>
      <p className="mt-2 text-sm leading-7 text-muted">You can withdraw permission here anytime. Human mentor chat and supported planning commands are separate. Read the <Link href={`${LEGAL.privacy.href}#ai-processing`} className="font-medium text-moss underline underline-offset-4">Privacy Policy</Link> for details.</p>
      <p className="mt-4 text-sm font-semibold" role="status">{consent === true ? "Permission granted" : consent === false ? "Permission off" : "Permission status temporarily unavailable"}</p>
      {!available && <p className="mt-2 text-sm text-muted">External AI is currently unavailable.</p>}
      {available && !termsAccepted && consent !== true && <p className="mt-2 text-sm"><Link href={termsAcceptancePath("/account")} className="font-medium text-moss underline underline-offset-4">Review the current learner terms</Link> before allowing external AI.</p>}
      {consent === false && available && termsAccepted && <Button className="mt-4" loading={busy} onClick={() => choose(true)}>Allow Google Gemini processing</Button>}
      {consent !== false && <Button className="mt-4" variant="soft" loading={busy} onClick={() => choose(false)}>Withdraw external AI permission</Button>}
      {error && <p className="callout mt-4" data-tone="danger" role="alert">{error}</p>}
    </section>
  );
}
