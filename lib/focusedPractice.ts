import type { SupabaseClient } from "@supabase/supabase-js";
import { hasKnowledgeCoverage } from "./careerCatalog";
import { LearningError } from "./localMl";

export const FOCUSED_PRACTICE_COUNT = 6;

export async function loadFocusedPracticeSkill(client: SupabaseClient, skillId: string) {
  const { data, error } = await client.from("skills").select("id,name").eq("id", skillId).maybeSingle();
  if (error) throw new LearningError("Could not load that skill. Try again shortly.", 503);
  if (!data || !hasKnowledgeCoverage(data.name)) return null;
  return { id: data.id as string, name: data.name as string };
}

export function focusedPracticeHref(skillId: string) {
  return `/practice-test?focus=${encodeURIComponent(skillId)}`;
}
