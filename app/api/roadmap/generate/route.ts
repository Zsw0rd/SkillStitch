import { trustedLearningWriter } from "@/lib/assessmentPersistence";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { buildRoadmapRows } from "@/lib/learningPlan";
import { getLearningContext } from "@/lib/learningContext";
import { LearningError } from "@/lib/localMl";
import { sameOrigin } from "@/lib/demo/server";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({error: "Invalid origin"}, {status: 403});
  const supabase = await createClient();
  const {data: {user}} = await supabase.auth.getUser();
  if (!user) return NextResponse.json({error: "unauthorized"}, {status: 401});
  try {
    const context = await getLearningContext(supabase, user.id);
    const [deps, resources, existing] = await Promise.all([
      supabase.from("skill_dependencies").select("prerequisite_skill_id,dependent_skill_id"),
      supabase.from("roadmap_courses").select("skill_id,completed,url").eq("user_id", user.id),
      supabase.from("user_roadmap").select("skill_id,status").eq("user_id", user.id).eq("role_id", context.roleId),
    ]);
    if (deps.error || resources.error || existing.error) throw new LearningError("Could not load roadmap progress.", 500);
    const statuses = new Map((existing.data || []).map(row => [row.skill_id, row.status]));
    // Canonical plan: one planLearning call over all skills + dependencies. Unassessed skills are stored as
    // category "Unassessed" (user_roadmap.category is unconstrained text), never "Missing".
    const rows = buildRoadmapRows(user.id, context.roleId, context.skills, deps.data || [], resources.data || [], statuses);
    const {error} = await trustedLearningWriter(supabase).from("user_roadmap").upsert(rows, {onConflict: "user_id,role_id,skill_id"});
    if (error) throw new LearningError("Could not save your roadmap.", 500);
    return NextResponse.json({ok: true, count: rows.length});
  } catch (error) {return NextResponse.json({error: error instanceof Error ? error.message : "Could not generate roadmap."}, {status: error instanceof LearningError ? error.status : 500});}
}
