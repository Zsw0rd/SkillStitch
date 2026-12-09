import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/AuthFrame";
import { TermsFields } from "@/components/TermsFields";
import { Button } from "@/components/ui/button";
import { safeNextPath } from "@/lib/auth/navigation";
import { learnerTermsAccepted } from "@/lib/legalAccount";
import { createAuthServerClient } from "@/lib/supabase/server";

export const metadata = { title: "Review learner terms · SkillStitch", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AcceptTermsPage({ searchParams }: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  const client = await createAuthServerClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user || user.is_anonymous) redirect(`/auth/login?${new URLSearchParams({ next })}`);
  const accepted = await learnerTermsAccepted(client, user.id).catch(() => null);
  if (accepted) redirect(next);

  return (
    <AuthFrame>
      <section>
        <p className="eyebrow mb-4">Before you continue</p>
        <h1>Review the learner terms.</h1>
        <p className="mt-3 text-[15px] leading-7 text-muted">Confirm your eligibility and accept the current terms to use your learning workspace.</p>
        {(accepted === null || params.error === "unavailable") && <p role="alert" className="callout mt-5" data-tone="danger">We couldn’t check or save your acceptance. Please try again.</p>}
        {params.error === "required" && <p role="alert" className="callout mt-5" data-tone="danger">Confirm your age and accept the current terms to continue.</p>}
        <form action="/api/account/terms" method="post" className="mt-6 space-y-4">
          <input type="hidden" name="next" value={next} />
          <TermsFields />
          <Button type="submit" className="w-full !min-h-12">Accept and continue</Button>
        </form>
        <div className="mt-7 flex flex-wrap items-center gap-x-5 border-t border-line pt-5 text-sm">
          <Link href="/account" className="inline-flex min-h-11 items-center text-forest underline underline-offset-4">Account and privacy controls</Link>
          <form action="/auth/logout" method="post">
            <button type="submit" className="inline-flex min-h-11 items-center text-forest underline underline-offset-4">Sign out</button>
          </form>
        </div>
      </section>
    </AuthFrame>
  );
}
