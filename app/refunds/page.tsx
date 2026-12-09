import { LegalEmail, LegalLink, LegalPage, legalMetadata } from "@/components/LegalPage";
import { LEGAL } from "@/lib/legal";

export const metadata = legalMetadata(LEGAL.refunds);

export default function RefundsPage() {
  return (
    <LegalPage
      policy={LEGAL.refunds}
      intro={<p>This policy explains how to stop a SkillStitch subscription renewal and get help with billing or access. A checkout marked Test Mode simulates payment and collects no real money. Live-payment and refund provisions apply only to actual commercial payments.</p>}
      sections={[
        {
          id: "cancel",
          title: "Cancel a recurring subscription",
          content: <>
            <ol>
              <li>Sign in to the account used for the subscription and open <LegalLink href="/pricing">Plans &amp; billing</LegalLink>.</li>
              <li>Use the cancellation action and check the status and access end date shown.</li>
              <li>If the action is unavailable or you cannot confirm cancellation, contact <LegalEmail /> with your account and payment reference.</li>
            </ol>
            <p>Cancellation normally stops the next renewal and keeps StitchUp through the current verified paid period. If no paid coverage exists, cancellation may take effect immediately. When verified paid access ends, the account returns to Free access under the applicable plan rules. A renewal already being processed may need a separate review. Signing out or requesting account deletion is separate from cancelling the subscription.</p>
          </>,
        },
        {
          id: "refund-grounds",
          title: "When to request a refund or billing correction",
          content: <>
            <p>Ordinary cancellation does not automatically refund the existing paid period. Contact us about a duplicate payment, an incorrect amount, a charge you did not authorize, a charge after effective cancellation, or purchased access that was unavailable or materially different from what was offered. We review the verified payment, cancellation and access records and handle the remedy required in the circumstances and by applicable law.</p>
            <p>If you suspect an unauthorized transaction, also contact your bank or payment provider promptly to protect your payment method and preserve any dispute rights.</p>
          </>,
        },
        {
          id: "request",
          title: "Send a billing request",
          content: <p>Email <LegalEmail /> from the account email if possible. Include the date, amount, currency, Razorpay payment or subscription reference if available, and a short description of the issue. Share only information needed to locate the payment. Keep passwords, one-time codes, card details and UPI PINs private. When a refund is approved, we arrange it through the payment provider where supported. Posting time depends on the provider and your bank or payment method.</p>,
        },
        {
          id: "consumer-rights",
          title: "Consumer remedies and grievances",
          content: <p>This policy preserves any mandatory rights and remedies you have under applicable consumer law. If your concern is unresolved, see <LegalLink href={LEGAL.contact.href}>Contact and Grievance Redressal</LegalLink>. See the <LegalLink href={LEGAL.terms.href}>Terms and Conditions</LegalLink> for digital delivery and payment verification.</p>,
        },
      ]}
    />
  );
}
