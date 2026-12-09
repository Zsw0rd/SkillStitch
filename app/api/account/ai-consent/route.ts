import { confirmedGeminiKey } from "@/lib/ai/privacy";
import { sameOriginRequest } from "@/lib/auth/recovery";
import { demoToken } from "@/lib/demo/server";
import { AI_NOTICE_VERSION, learnerTermsAccepted } from "@/lib/legalAccount";
import { readBoundedText } from "@/lib/requestBody";
import { createAuthServerClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });

export async function POST(request: Request) {
  if (!sameOriginRequest(request) || await demoToken()) return reply({ error: "Use your signed-in account to change this setting." }, 403);
  const input = await readBoundedText(request, 1024).then(value => JSON.parse(value)).catch(() => null);
  if (input?.version !== AI_NOTICE_VERSION || typeof input.granted !== "boolean") {
    return reply({ error: "Refresh Account & privacy to review the current AI notice." }, 400);
  }
  const client = await createAuthServerClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user || user.is_anonymous) return reply({ error: "Sign in to change this setting." }, 401);
  if (input.granted) {
    if (!confirmedGeminiKey()) return reply({ error: "External AI is currently unavailable." }, 503);
    const accepted = await learnerTermsAccepted(client, user.id).catch(() => null);
    if (accepted === null) return reply({ error: "We couldn’t check your terms status. Please try again." }, 503);
    if (!accepted) return reply({ error: "Review and accept the current learner terms before allowing external AI." }, 403);
  }
  const { error } = await client.rpc("vf_set_external_ai_consent", { p_version: AI_NOTICE_VERSION, p_granted: input.granted });
  if (error) return reply({ error: "We couldn’t save your AI choice. Please try again." }, 503);
  return reply({ granted: input.granted });
}
