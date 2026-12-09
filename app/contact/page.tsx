import { LegalEmail, LegalLink, LegalPage, legalMetadata } from "@/components/LegalPage";
import { LEGAL } from "@/lib/legal";

export const metadata = legalMetadata(LEGAL.contact);

export default function ContactPage() {
  return (
    <LegalPage
      policy={LEGAL.contact}
      intro={<p>Email <LegalEmail /> for account support, billing, privacy requests, accessibility concerns, legal correspondence or grievances. SkillStitch is an independently operated educational technology platform based in {LEGAL.location}.</p>}
      sections={[
        {
          id: "submit",
          title: "Submit a request or grievance",
          content: <>
            <p>Use a subject that describes the issue, such as “Privacy request,” “Billing grievance,” or “Accessibility.” Include the affected feature, relevant date, any support or payment reference and the resolution you are seeking. Where possible, use the email associated with the account. For reports about submitted content, include the relevant link or location and describe the concern or right involved.</p>
            <p>Keep passwords, one-time codes, financial credentials, government IDs and unrelated personal information private. We may ask for limited additional information to verify identity, authority or the payment in question.</p>
          </>,
        },
        {
          id: "account-and-billing",
          title: "Account and billing controls",
          content: <p>Use <LegalLink href="/account">Account &amp; privacy</LegalLink> to download supported account data, change your external AI preference or request account deletion. The <LegalLink href={LEGAL.privacy.href}>Privacy Policy</LegalLink> describes the information SkillStitch handles and the choices available to you. Use <LegalLink href="/pricing">Plans &amp; billing</LegalLink> to manage an available subscription, and the <LegalLink href={LEGAL.refunds.href}>Cancellation and Refund Policy</LegalLink> to check what to include in a billing enquiry.</p>,
        },
        {
          id: "follow-up",
          title: "Review and escalation",
          content: <>
            <p>SkillStitch reviews requests through the official inbox and follows the acknowledgement and resolution deadlines that apply to the request under law. If you have a previous reply or reference, include it when following up.</p>
            <p>For a consumer complaint in India, you may also contact the <LegalLink href="https://consumeraffairs.gov.in/pages/nch">National Consumer Helpline</LegalLink> or seek a remedy from the competent consumer commission or other authority available under law.</p>
          </>,
        },
      ]}
    />
  );
}
