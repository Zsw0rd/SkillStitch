import type { SupabaseClient } from "@supabase/supabase-js";
import { demoService } from "./demo/server";
import { createAdminClient } from "./supabase/admin";
import { isMissingPracticalRunTable, practicalRunGrade, PRACTICAL_RUN_CHALLENGES, PRACTICAL_RUN_LIMIT, type PracticalRunGrade } from "./practicalRun";

export async function savePracticalRun(client: SupabaseClient, owner: string, result: {
  id: string; checkedAt: number; grade: PracticalRunGrade;
}) {
  const { id, checkedAt, grade } = result;
  const row = { id, user_id: owner, checked_at: new Date(checkedAt).toISOString(), challenge_version: grade.version, checks: grade.checks };
  const token = (client as SupabaseClient & { __demoToken?: string }).__demoToken;
  if (token) {
    await demoService("practical-runs", { action: "save", row }, token);
    return true;
  }
  const { error } = await createAdminClient().from("practical_run_results")
    .upsert(row, { onConflict: "user_id,id", ignoreDuplicates: true }).abortSignal(AbortSignal.timeout(5000));
  if (isMissingPracticalRunTable(error)) return false;
  if (error) throw new Error("Could not save your practical result.");
  return true;
}

type ResultRow = { id: string; checked_at: string; saved_at: string; challenge_version: string; checks: boolean[] };

export async function loadPracticalRuns(client: SupabaseClient, owner: string) {
  const token = (client as SupabaseClient & { __demoToken?: string }).__demoToken;
  let rows: ResultRow[];
  if (token) {
    const result = await demoService("practical-runs", { action: "list" }, token);
    rows = result.rows;
  } else {
    const { data, error } = await client.from("practical_run_results")
      .select("id,checked_at,saved_at,challenge_version,checks")
      .eq("user_id", owner).order("saved_at", { ascending: false }).order("id", { ascending: false }).limit(PRACTICAL_RUN_LIMIT);
    if (isMissingPracticalRunTable(error)) return { available: false, items: [] };
    if (error) throw new Error("Could not load your saved practical results.");
    rows = data || [];
  }
  const items = rows.slice(0, PRACTICAL_RUN_LIMIT).map(row => {
    const grade = practicalRunGrade.parse({ version: row.challenge_version, checks: row.checks });
    const { title, skill, skillKey, href, checks } = PRACTICAL_RUN_CHALLENGES[grade.version];
    return {
      id: row.id, challengeVersion: grade.version, title, skill, skillKey, href, checkedAt: row.checked_at, savedAt: row.saved_at,
      checksPassed: grade.checks.filter(Boolean).length,
      checks: grade.checks.map((passed, index) => ({ criterion: checks[index], passed })),
    };
  });
  return { available: true, items };
}
