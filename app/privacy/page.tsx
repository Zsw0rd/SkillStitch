import { LegalEmail, LegalLink, LegalPage, legalMetadata } from "@/components/LegalPage";
import { LEGAL } from "@/lib/legal";

export const metadata = legalMetadata(LEGAL.privacy);

export default function PrivacyPage() {
  return (
    <LegalPage
      policy={LEGAL.privacy}
      intro={<p>SkillStitch is an independently operated educational technology platform based in {LEGAL.location}. This policy explains how the operator of SkillStitch handles information from website visitors and people using the learning workspace.</p>}
      sections={[
        {
          id: "accounts",
          title: "Visitors, accounts and Google sign-in",
          content: <>
            <p>Hosting and security services may process request and device information such as IP address, browser details, timestamps, requested pages and errors. SkillStitch records operational information such as request status, duration and activity limits to keep the service reliable and prevent abuse. If you contact us, we use the details you provide to investigate or reply.</p>
            <p>When you create an account, Supabase Auth processes your email, sign-in credentials or provider identity, verification and session information. The email signup form also asks for a name and course or background, with an optional phone number. SkillStitch uses your account identifier, email and profile to operate your workspace and provide support. We keep a record of the terms version you accepted, your adult eligibility confirmation and relevant timestamps. Your choice about external AI is recorded separately.</p>
            <p>If you sign in with Google, Supabase Auth receives your Google account identifier and basic profile details such as email, display name and profile picture. Google sign-in may create a basic account record before you confirm eligibility and accept the learner terms. These details are used to sign you in, maintain your account and prepare your profile. SkillStitch requests basic sign-in information, with no access to Gmail or Google Drive. Google sign-in data is used to provide and secure your account and is handled subject to the <LegalLink href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</LegalLink>. You can revoke Google access in your Google Account settings and request removal of stored SkillStitch records separately.</p>
          </>,
        },
        {
          id: "learning-data",
          title: "Profiles, assessments and career guidance",
          content: <>
            <p>Your workspace can contain details you enter about your education, course, skills, study preferences, career goals and experience. It can also contain assessment answers and results, skill scores, resource progress, practice records, learning history, career reflections, plans or roadmaps. SkillStitch uses this information to score work, show progress and help you identify learning options. Some career pathways and advanced tools have limited coverage or availability. Their recommendations and scores guide learning and are separate from professional credentials or hiring decisions.</p>
            <p>If you paste a job description into the job-gap tool, the tool compares it with your available skill evidence. You can choose to keep that draft in the current browser tab. A downloadable Skill Passport, when available, compiles selected evidence for you to review and share yourself.</p>
          </>,
        },
        {
          id: "resumes",
          title: "Resume uploads",
          content: <p>When you upload a PDF or DOCX resume, SkillStitch’s learning service extracts text and may use on-service optical character recognition on scanned pages. The extraction can include any contact details, education, experience, skills and projects in the document. The application returns the extraction to your browser for review and has no workflow that saves the original file or the full extraction after processing. The upload is processed by SkillStitch’s learning service without sending the file to Gemini. If you apply a suggestion, selected fields such as your name, skills or target role may be saved to your profile. Remove unnecessary identifiers, sensitive information and other people’s details before uploading.</p>,
        },
        {
          id: "ai-processing",
          title: "AI chat and external processing",
          content: <>
            <p>When external AI is available and you have opted in, SkillStitch sends your message, recent conversation context and selected learning details, such as skill scores and target track, to Google’s Gemini API for an answer. Gemini may also receive excerpts of your message and the generated reply for moderation. SkillStitch stores your messages, replies and any moderation flags in its application database. Authorized staff may review flagged content.</p>
            <p>The prompts limit the learning details used for the feature. Free-text messages or planning labels may still identify you or others. Keep names, contact information, credentials, confidential material and sensitive details out of AI inputs. Google’s terms distinguish between paid and unpaid processing. SkillStitch requires a deployment configured for paid API processing before it offers external AI for learner data. Under its paid-service terms, Google uses submitted content to provide the service, does not use prompts or responses to improve its products and may log requests and responses for a limited period for abuse detection and required disclosures. See the <LegalLink href="https://aistudio.google.com/docs/terms#paid-services">Gemini API terms</LegalLink>.</p>
            <p>You can withdraw optional external AI permission in <LegalLink href="/account#external-ai">Account &amp; privacy</LegalLink>. Withdrawal stops new external AI use under that permission. A request already sent can finish, and previous conversations remain subject to the retention and deletion process below. Human mentor messaging and the learning tools that run within SkillStitch do not depend on this permission.</p>
          </>,
        },
        {
          id: "sage",
          title: "Sage planning, memory and automation",
          content: <>
            <p>The Sage planning agent is a limited, feature-controlled capability. If it is available to your account and you turn it on, it uses learning signals, goals, planning preferences and structured memory to propose tasks, organize your plans and surface reminders. It saves plan versions, goals, tasks, memory entries, notifications, action and approval history, and usage records. Planning and scheduling can run within SkillStitch without an external model.</p>
            <p>Where Sage’s optional model mode is enabled and you have opted in to external AI, Gemini may receive the current message, bounded conversation history and a selection of planning data such as your track, skill scores, goal and task labels, time budget and local dates. The planning data sent depends on the request and can include details you entered. Sage’s stored planning history and memory are kept in SkillStitch. The service sends selected context for the interaction instead of sending an entire account or memory record.</p>
            <p>Changes proposed by the model require your approval. Certain direct commands and enabled planning routines can operate within their assigned permissions. The Sage Control Centre lets you review proposals and actions and pause or turn off the agent. Pausing or turning off Sage affects future automation and does not erase the stored history.</p>
          </>,
        },
        {
          id: "mentorship-and-submissions",
          title: "Human mentorship and practical work",
          content: <>
            <p>If you have an assigned human mentor, they can see the information available to that role, including messages in the human mentorship conversation and the learning evidence you share with them. SkillStitch administrators can access records needed to manage accounts, assignments, support, access requests, safety and moderation, within their roles. Human mentor messages are stored in the application and are separate from Gemini chat.</p>
            <p>Private practical drafts can include your notes, evidence and links. When you share a saved version, your currently assigned mentor can view it and provide feedback. A reassignment does not share earlier versions with a new mentor. You can revoke a mentor’s access to a shared version while keeping your own submission and feedback history. Automated practical checks process the query or formula you enter. If you save a run, the saved result records details such as the exercise version, timings and check outcomes without storing that query or formula in the saved run record.</p>
          </>,
        },
        {
          id: "payments",
          title: "Subscriptions and payment information",
          content: <p>Where a checkout is available, Razorpay handles the payment details you provide to its checkout and any recurring authorization. SkillStitch sends transaction or plan details and a checkout reference. It uses provider identifiers, verification information, subscription status, billing events and paid-through dates to verify purchases, manage access and investigate billing issues. SkillStitch does not receive or store full payment card numbers or UPI PINs. Screens marked Test Mode simulate payment and do not collect a real payment. See the <LegalLink href="https://razorpay.com/privacy-policy/">Razorpay Privacy Policy</LegalLink> and the SkillStitch <LegalLink href={LEGAL.refunds.href}>Cancellation and Refund Policy</LegalLink>.</p>,
        },
        {
          id: "storage",
          title: "Cookies, browser storage and demonstrations",
          content: <>
            <p>Cookies support sign-in, session continuity, sign-in and recovery security, and temporary demo sessions. Browser tab storage can keep an unfinished assessment’s session token, selected answers and place in the assessment, and can keep a job-posting draft if you choose. Assessment recovery checks account and session expiry. Clearing cookies or tab storage can sign you out or lose a draft. These storage functions support the workspace. The site does not install advertising cookies for these purposes.</p>
            <p>Temporary demos use disposable session data separate from registered accounts. A session can hold activity from the tools you try until you end the demo or its lease expires. Expired records are removed through cleanup. Avoid entering real personal information in a demo and save anything you need elsewhere before ending it.</p>
          </>,
        },
        {
          id: "providers-and-transfers",
          title: "Service providers and processing locations",
          content: <p>Vercel hosts the site and hosted learning runtime. Supabase provides authentication, the application database and storage services. Google handles Google sign-in and, when enabled and permitted, separate Gemini processing. Razorpay handles the checkout functions described above. These providers can process service data in India or other countries, depending on their infrastructure and the service in use. We may also disclose information when legally required or to address fraud, security incidents or harm, as permitted by law. External learning sites operate under their own privacy practices once you visit them.</p>,
        },
        {
          id: "retention",
          title: "Retention and security",
          content: <p>Account and learning records can remain while your account operates. After a verified deletion request, retention can differ by record, including where needed for billing, legal, security or dispute purposes. Short-lived demo data expires as described above. Service providers’ logs and backup copies follow their applicable retention and cleanup processes. SkillStitch uses controls such as authenticated sessions, role permissions and database access rules to restrict access to personal information.</p>,
        },
        {
          id: "privacy-choices",
          title: "Exports, deletion and privacy requests",
          content: <>
            <p>You can update available profile fields and use <LegalLink href="/account">Account &amp; privacy</LegalLink> to download a JSON copy of supported application records or to submit or cancel a deletion request before it is closed. The export covers your own supported records. It excludes credentials, other people’s messages and internal staff or security records. Contact us if the self-service export cannot cover your request.</p>
            <p>An administrator reviews deletion requests. Actual deletion is a separate step after verification and any necessary operational checks, including management of active billing authorizations or staff responsibilities. An administrator closing a request is separate from actual erasure.</p>
            <p>To request access, correction, erasure, withdrawal of consent or another privacy right available under applicable law, email <LegalEmail /> or follow the <LegalLink href={LEGAL.contact.href}>grievance process</LegalLink>. We may ask for enough information to confirm your identity or authority. Withdrawing optional consent may limit the corresponding feature.</p>
          </>,
        },
        {
          id: "children-and-updates",
          title: "Age eligibility and policy updates",
          content: <>
            <p>SkillStitch is intended for people aged {LEGAL.minimumAge} or older. If you believe someone under {LEGAL.minimumAge} has created an account or supplied personal information, contact <LegalEmail /> so we can investigate and address the records.</p>
            <p>Changes appear on this page with a version and effective date. We provide additional notice or request a new choice when a material change or applicable law requires it.</p>
          </>,
        },
      ]}
    />
  );
}
