import { NextResponse } from "next/server";
import { safeNextPath } from "@/lib/auth/navigation";
import { sameOriginRequest } from "@/lib/auth/recovery";
import { demoToken } from "@/lib/demo/server";
import { LEGAL } from "@/lib/legal";
import { termsAcceptancePath } from "@/lib/legalAccount";
import { readBoundedText } from "@/lib/requestBody";
import { createAuthServerClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  if (!sameOriginRequest(request) || await demoToken()) {
    return NextResponse.json({ error: "Use your signed-in account to accept the terms." }, { status: 403, headers });
  }
  const respond = (path: string) => NextResponse.redirect(new URL(path, request.url), { status: 303, headers });
  const input = await readBoundedText(request, 4096).then(value => new URLSearchParams(value)).catch(() => null);
  const next = safeNextPath(input?.get("next"));
  const client = await createAuthServerClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user || user.is_anonymous) return respond(`/auth/login?${new URLSearchParams({ next })}`);

  if (input?.get("terms_accepted") !== "yes" || input.get("age_18_confirmed") !== "yes" || input.get("terms_version") !== LEGAL.terms.version) {
    return respond(termsAcceptancePath(next, "required"));
  }
  const { error } = await client.rpc("vf_accept_learner_terms", { p_version: LEGAL.terms.version, p_adult: true });
  return respond(error ? termsAcceptancePath(next, "unavailable") : next);
}
