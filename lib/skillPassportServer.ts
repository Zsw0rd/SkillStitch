import type { SupabaseClient } from "@supabase/supabase-js";
import { loadPracticalWorkspace } from "./practicalServer";
import { loadPracticalRuns } from "./practicalRunServer";
import { PRACTICAL_RUN_LIMIT } from "./practicalRun";
import {
  PASSPORT_ASSESSMENT_LIMIT, PASSPORT_PRACTICAL_LIMIT, PASSPORT_STATUS, passportPracticalEvidence,
} from "./skillPassport";

export async function loadSkillPassport(
  client: SupabaseClient,
  owner: string,
  { includeWork = false, now = new Date() } = {},
) {
  const demo = Boolean((client as SupabaseClient & { __demoToken?: string }).__demoToken);
  const limit = PASSPORT_ASSESSMENT_LIMIT;
  const [profile, scores, daily, practice, lessons, practical, executable] = await Promise.all([
    client.from("profiles").select("full_name").eq("id", owner).maybeSingle(),
    client.from("user_skill_scores").select("skill_id,score,updated_at,skills(name)").eq("user_id", owner).order("skill_id"),
    client.from("daily_attempts").select("id,completed_at,correct_count,total_count,difficulty_level")
      .eq("user_id", owner).not("completed_at", "is", null).order("completed_at", { ascending: false }).order("id").limit(limit),
    client.from("practice_attempts").select("id,created_at,correct_count,total_count,difficulty_level")
      .eq("user_id", owner).order("created_at", { ascending: false }).order("id").limit(limit),
    client.from("course_assessments").select("id,created_at,score,total,passed,course_id")
      .eq("user_id", owner).order("created_at", { ascending: false }).order("id").limit(limit),
    readPracticalEvidence(client, owner, demo, includeWork),
    loadPracticalRuns(client, owner),
  ]);
  if ([profile, scores, daily, practice, lessons].some(query => query.error)) {
    throw new Error("Could not load your assessment evidence.");
  }
  const courseIds = [...new Set((lessons.data || []).map(row => row.course_id))];
  const courses = courseIds.length
    ? await client.from("roadmap_courses").select("id,title").eq("user_id", owner).in("id", courseIds)
    : { data: [], error: null };
  if (courses.error) throw new Error("Could not load your lesson evidence.");
  const titles = new Map((courses.data || []).map(row => [row.id, row.title]));

  return {
    format: "skillstitch-skill-passport",
    version: 1,
    generatedAt: now.toISOString(),
    status: PASSPORT_STATUS,
    evidenceEnvironment: demo ? "temporary_demo" : "account",
    learnerName: profile.data?.full_name?.trim() || null,
    scope: {
      recentRecordsPerAssessmentType: limit,
      recentActivePracticalSubmissions: PASSPORT_PRACTICAL_LIMIT,
      submittedWorkIncluded: includeWork,
      practicalEvidenceAvailable: practical.available,
      recentExecutablePracticalResults: PRACTICAL_RUN_LIMIT,
      executablePracticalResultsAvailable: executable.available,
    },
    knowledgeScores: (scores.data || []).map(row => ({
      id: row.skill_id,
      skill: relatedSkillName(row.skills),
      score: Number(row.score),
      updatedAt: row.updated_at,
    })).filter(score => score.skill !== null).sort((left, right) => left.skill!.localeCompare(right.skill!)),
    assessments: [
      ...(daily.data || []).map(row => ({ id: row.id, kind: "Daily assessment", title: "Daily assessment", date: row.completed_at,
        percent: percentage(row.correct_count, row.total_count), correct: row.correct_count, questions: row.total_count, difficulty: row.difficulty_level })),
      ...(practice.data || []).map(row => ({ id: row.id, kind: "Practice assessment", title: "Practice assessment", date: row.created_at,
        percent: percentage(row.correct_count, row.total_count), correct: row.correct_count, questions: row.total_count, difficulty: row.difficulty_level })),
      ...(lessons.data || []).map(row => ({ id: row.id, kind: "Lesson check", title: titles.get(row.course_id) || "Lesson check", date: row.created_at,
        percent: Number(row.score), questions: row.total, passed: row.passed })),
    ].sort((left, right) => right.date.localeCompare(left.date)),
    practicalEvidence: practical.items,
    executablePracticalResults: executable.items,
  };
}

export function relatedSkillName(value: { name: string } | { name: string }[] | null) {
  return (Array.isArray(value) ? value[0] : value)?.name || null;
}

function percentage(correct: number, total: number) {
  return total > 0 ? Math.round(100 * correct / total) : null;
}

async function readPracticalEvidence(client: SupabaseClient, owner: string, demo: boolean, includeWork: boolean) {
  if (demo) {
    const workspace = await loadPracticalWorkspace(client, owner);
    return { available: workspace.available, items: passportPracticalEvidence(workspace.submissions, workspace.reviews, includeWork) };
  }
  const source = client.from("practical_submissions");
  const query = includeWork
    ? source.select("id,brief,revision,submitted_at,withdrawn_at,content,links")
    : source.select("id,brief,revision,submitted_at,withdrawn_at");
  const { data: submissions, error } = await query
    .eq("user_id", owner).is("withdrawn_at", null).order("submitted_at", { ascending: false }).order("id").limit(PASSPORT_PRACTICAL_LIMIT);
  if (error && ["42P01", "PGRST205"].includes(error.code)) return { available: false, items: [] };
  if (error) throw new Error("Could not load your practical evidence.");
  if (!submissions?.length) return { available: true, items: [] };
  const { data: reviews, error: reviewError } = await client.from("practical_reviews")
    .select("submission_id,verdict,criteria,created_at").eq("user_id", owner).in("submission_id", submissions.map(row => row.id));
  if (reviewError) throw new Error("Could not load your rubric results.");
  return { available: true, items: passportPracticalEvidence(submissions, reviews || [], includeWork) };
}
