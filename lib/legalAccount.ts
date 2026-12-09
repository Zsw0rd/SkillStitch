import type { SupabaseClient } from "@supabase/supabase-js";
import { safeNextPath } from "@/lib/auth/navigation";
import { LEGAL } from "@/lib/legal";

export const AI_NOTICE_VERSION = "2026-12-06";
export const ACCEPT_TERMS_PATH = "/auth/accept-terms";

export function termsAcceptancePath(next: unknown, error?: "required" | "unavailable") {
  const query = new URLSearchParams({ next: safeNextPath(next) });
  if (error) query.set("error", error);
  return `${ACCEPT_TERMS_PATH}?${query}`;
}

export async function learnerTermsAccepted(client: SupabaseClient, userId: string) {
  const { data, error } = await client.from("legal_terms_acceptances").select("version")
    .eq("user_id", userId).eq("version", LEGAL.terms.version).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function externalAiConsent(client: SupabaseClient, userId: string) {
  const { data, error } = await client.from("legal_ai_consents").select("withdrawn_at")
    .eq("user_id", userId).eq("version", AI_NOTICE_VERSION).maybeSingle();
  if (error) throw error;
  return data?.withdrawn_at === null;
}
