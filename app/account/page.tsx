import { redirect } from "next/navigation";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { AdminShell } from "@/components/AdminShell";
import { createAuthServerClient } from "@/lib/supabase/server";
import { demoToken } from "@/lib/demo/server";
import { ACCOUNT_REQUEST_COLUMNS } from "@/lib/account";
import { confirmedGeminiKey } from "@/lib/ai/privacy";
import { LEGAL } from "@/lib/legal";
import { externalAiConsent, learnerTermsAccepted, termsAcceptancePath } from "@/lib/legalAccount";
import { AiConsentControls } from "./AiConsentControls";
import { AccountControls } from "./ui";

export const metadata = { title: "Account & privacy · SkillStitch" };
export const dynamic = "force-dynamic";

export default async function AccountPage() {
  if (await demoToken()) return <AppShell><section className="mx-auto max-w-3xl"><header className="page-header"><div><p className="eyebrow mb-2">Temporary workspace</p><h1 className="page-title">Account & privacy.</h1></div></header><p className="callout" data-tone="info">Account export, password recovery and deletion requests apply to a signed-in personal account. This demo contains disposable example data. Use End demo & delete data in the demo banner to leave it.</p><Link href="/profile" className="secondary-link mt-6">Back to the demo profile →</Link></section></AppShell>;
  const client = await createAuthServerClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) redirect("/auth/login?next=/account");
  const [request, staff, termsAccepted, aiConsent] = await Promise.all([
    client.from("account_deletion_requests").select(ACCOUNT_REQUEST_COLUMNS).eq("user_id", user.id).maybeSingle(),
    client.from("admin_users").select("admin_role,display_name").eq("id", user.id).maybeSingle(),
    learnerTermsAccepted(client, user.id).catch(() => false),
    externalAiConsent(client, user.id).catch(() => null),
  ]);
  const content = <div className="mx-auto max-w-3xl"><header className="page-header"><div><p className="eyebrow mb-2">Your account, your choices</p><h1 className="page-title">Account & privacy.</h1><p className="page-description">Manage your sign-in, take a copy of your learning records, or ask for your account to be removed.</p></div><Link href={staff.data ? "/admin/profile" : "/profile"} className="secondary-link">Back to profile ↗</Link></header>
    <div className="mb-10 flex flex-wrap gap-x-6 gap-y-1 border-y border-line py-2 text-sm font-medium text-moss [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:underline [&_a]:underline-offset-4" aria-label="Account policy and billing links">
      <Link href={LEGAL.privacy.href}>Privacy Policy</Link>
      <Link href={LEGAL.terms.href}>Terms and Conditions</Link>
      <Link href={LEGAL.contact.href}>Support and grievances</Link>
      <Link href="/pricing">Plans and billing</Link>
      {!staff.data && !termsAccepted && <Link href={termsAcceptancePath("/account")}>Accept the current learner terms</Link>}
    </div>
    {!staff.data && <div className="mb-10"><AiConsentControls initialConsent={aiConsent} available={Boolean(confirmedGeminiKey())} termsAccepted={termsAccepted} /></div>}
    <AccountControls email={user.email || ""} passwordAccount={!!user.identities?.some(identity => identity.provider === "email")} verifiedEmail={!!user.email_confirmed_at} initialRequest={request.data} requestUnavailable={!!request.error} />
  </div>;
  return staff.data ? <AdminShell role={staff.data.admin_role} displayName={staff.data.display_name || user.email}>{content}</AdminShell> : <AppShell displayName={user.user_metadata?.full_name || user.email}>{content}</AppShell>;
}
