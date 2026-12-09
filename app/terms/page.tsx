import { LegalEmail, LegalLink, LegalPage, legalMetadata } from "@/components/LegalPage";
import { LEGAL } from "@/lib/legal";
import { formatPlanPrice } from "@/lib/subscriptionPlans";

export const metadata = legalMetadata(LEGAL.terms);

export default function TermsPage() {
  return (
    <LegalPage
      policy={LEGAL.terms}
      intro={<p>These terms apply to the learning services offered through <LegalLink href={LEGAL.website}>skillstitch.in</LegalLink> by the operator of SkillStitch, an independently operated educational technology platform based in {LEGAL.location}. Read these terms and the <LegalLink href={LEGAL.privacy.href}>Privacy Policy</LegalLink> before creating an account.</p>}
      sections={[
        {
          id: "eligibility-and-accounts",
          title: "Eligibility and account security",
          content: <p>You must be at least {LEGAL.minimumAge} and able to enter into a binding agreement to register or use the learning workspace. Use an account you are authorized to control. Provide accurate registration details, keep your account and credentials secure, and contact us promptly if you suspect unauthorized access. By accepting these terms, you confirm your eligibility. Google sign-in is also subject to Google’s terms for your account. Optional external AI permission is a separate choice.</p>,
        },
        {
          id: "acceptable-use",
          title: "Acceptable use and assessment integrity",
          content: <>
            <p>Use SkillStitch for lawful learning, career development and related professional preparation. The following activities are prohibited.</p>
            <ul>
              <li>Harassing or impersonating others, distributing unlawful content, sending spam or uploading content that infringes another person’s rights.</li>
              <li>Accessing other users’ records without permission, disrupting the service, distributing malware, using unauthorized automated access or bypassing security or usage limits.</li>
              <li>Trying to obtain protected assessment answers, having another person or tool complete an assessment on your behalf when the assessment rules prohibit it, falsifying evidence or representing self-reported work as verified work.</li>
              <li>Uploading third-party confidential data or personal information that you lack permission to use or share.</li>
            </ul>
          </>,
        },
        {
          id: "learning-services",
          title: "Learning tools, resumes and career guidance",
          content: <>
            <p>SkillStitch provides skill assessments, practical exercises, progress records, curated resources, personalized roadmaps and career exploration. Coverage and feature availability vary. Resume extraction and job-gap analysis help you review information you supply. Check the extraction before applying it. A skill listed on a resume remains a self-reported claim even if SkillStitch suggests it for your profile.</p>
            <p>SkillStitch does not guarantee employment, internships, salary increases, examination results, professional qualifications or any specific career outcome. Assessment scores, recommended roles, learning roadmaps and evidence summaries support self-directed learning. Verify independent qualification and hiring requirements before relying on them.</p>
          </>,
        },
        {
          id: "mentorship-and-ai",
          title: "Human mentorship, AI responses and Sage",
          content: <>
            <p>Where available, an assigned human mentor can give educational feedback through chat and review shared practical work. Assignment, availability and response times can vary. Use this channel for learning support and take professional decisions independently.</p>
            <p>AI-generated explanations and recommendations can be incomplete, inaccurate or out of date. Check important information before relying on it. Use AI for educational and professional preparation within the rules for the activity. External AI is optional and depends on service availability, plan limits and your separate privacy choice. The <LegalLink href={LEGAL.privacy.href}>Privacy Policy</LegalLink> describes what is sent to Google and how to withdraw permission.</p>
            <p>When available, the Sage planning agent can read selected learning context and manage tasks, reminders and plans within the permissions you choose. Review changes and permissions in the Control Centre. Model-proposed changes require your approval. Enabled routines and direct commands can take permitted actions, and the Control Centre shows pending proposals and available undo actions. You can pause or turn off Sage. Marking a planner task complete does not change an official assessment, skill score or verified learning result.</p>
          </>,
        },
        {
          id: "pricing-and-billing",
          title: "Free and paid plans, billing and authorization",
          content: <>
            <p>SkillStitch is available on two plans. The Free plan has no charge. StitchUp is a paid subscription priced at {formatPlanPrice("monthly")} per month or {formatPlanPrice("yearly")} per year, in Indian rupees. The features included in each plan are listed on <LegalLink href="/pricing">Plans &amp; billing</LegalLink>. Before you pay, checkout shows the plan, the billing interval and the total payable.</p>
            <p>StitchUp payments are processed by Razorpay, our payment partner. When you subscribe, you authorize Razorpay to charge the amount shown at the start of each billing interval until you cancel or the authorization ends. Your payment method and any recurring mandate are also subject to the terms of your bank or payment provider. SkillStitch does not receive or store your full card number or UPI PIN.</p>
            <p>You can cancel renewal at any time from <LegalLink href="/pricing">Plans &amp; billing</LegalLink>. Cancellation stops future charges, and your StitchUp access continues until the end of the period you have already paid for. For incorrect or duplicate charges, unauthorized transactions or paid access that has not been applied, see the <LegalLink href={LEGAL.refunds.href}>Cancellation and Refund Policy</LegalLink>.</p>
          </>,
        },
        {
          id: "digital-delivery",
          title: "Digital delivery and availability",
          content: <>
            <p>SkillStitch delivers access online through the account used for checkout. StitchUp becomes available after SkillStitch verifies payment coverage for the current period with Razorpay. Completing checkout can leave access pending while verification finishes. Check your billing status or contact <LegalEmail /> if a verified payment has not unlocked access. The service is digital and involves no physical shipment.</p>
            <p>Scheduled maintenance and issues with networks or third-party providers can occasionally affect availability. We improve SkillStitch over time, so individual features may change or be replaced. If a change materially affects a paid service, the remedies in the <LegalLink href={LEGAL.refunds.href}>Cancellation and Refund Policy</LegalLink> and applicable consumer law remain available.</p>
          </>,
        },
        {
          id: "ownership-and-resources",
          title: "Your content, intellectual property and external resources",
          content: <>
            <p>You retain the rights you hold in the materials you submit. You give SkillStitch permission to store, process, reproduce and display submitted content as reasonably needed to deliver the functions you use, including responding to support requests, moderating the service and sharing evidence with the mentor you authorize. Upload only material that you have the right to provide. The Privacy Policy describes controls and processing related to your content.</p>
            <p>The SkillStitch name, interface, assessments and original materials are protected by applicable rights. You may use them to access the service and pursue your learning. Third-party software, fonts, resources and other content remain subject to their applicable licenses or terms. External courses and links may have their own prices, conditions and privacy practices. Check the provider’s requirements before enrolling or sharing information.</p>
          </>,
        },
        {
          id: "suspension-and-termination",
          title: "Suspension and account closure",
          content: <p>SkillStitch may restrict an account or specific feature for material breaches of these terms, a security or safety risk, or a legal requirement. Where practical and lawful, we will explain the restriction and give you a way to contact us. You can stop using the service at any time and request deletion through <LegalLink href="/account">Account &amp; privacy</LegalLink>. If you have a recurring subscription, manage its renewal separately. Closing an account or submitting a deletion request does not by itself cancel a payment authorization or create a refund.</p>,
        },
        {
          id: "consumer-rights",
          title: "Responsibility, consumer rights and disputes",
          content: <>
            <p>Use reasonable judgment when relying on learning material or AI output. To the extent the law allows, SkillStitch is responsible for losses that are reasonably foreseeable from its own breach. Any liability or remedy that law prevents us from restricting remains available. Your applicable consumer rights, including remedies for non-delivery, deficient service or unauthorized charges, are preserved.</p>
            <p>The laws of India govern these terms. You may contact <LegalEmail /> or use the <LegalLink href={LEGAL.contact.href}>grievance process</LegalLink> to try to resolve a concern. You may also use a competent court, consumer commission or other remedy available under applicable law.</p>
          </>,
        },
        {
          id: "updates",
          title: "Updates to these terms",
          content: <p>We publish changes here with a version and effective date. When material changes require renewed acceptance, SkillStitch asks you to review and accept the revised terms before continuing to use the workspace. We provide notices required by law, including for any commercial change affecting a recurring charge.</p>,
        },
      ]}
    />
  );
}
