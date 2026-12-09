export const LEGAL = {
  name: "SkillStitch",
  website: "https://skillstitch.in",
  email: "hq@skillstitch.in",
  location: "Bengaluru, Karnataka, India",
  minimumAge: 18,
  effectiveDate: "2026-12-06",
  privacy: {
    href: "/privacy",
    label: "Privacy",
    title: "Privacy Policy",
    description: "How SkillStitch handles account and learning data, AI processing, browser storage and privacy requests.",
    version: "2026-12-06",
  },
  terms: {
    href: "/terms",
    label: "Terms",
    title: "Terms and Conditions",
    description: "The terms for using SkillStitch's learning workspace, assessments, mentorship, AI features and subscriptions.",
    version: "2026-12-06",
  },
  refunds: {
    href: "/refunds",
    label: "Refunds",
    title: "Cancellation and Refund Policy",
    description: "How to stop SkillStitch subscription renewals and request help with a payment, refund or missing access.",
    version: "2026-12-06",
  },
  contact: {
    href: "/contact",
    label: "Contact",
    title: "Contact and Grievance Redressal",
    description: "Contact SkillStitch about support, billing, privacy, rights, accessibility or other grievances.",
    version: "2026-12-06",
  },
} as const;

export const LEGAL_PAGES = [LEGAL.privacy, LEGAL.terms, LEGAL.refunds, LEGAL.contact] as const;
