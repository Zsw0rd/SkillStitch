import { operationBudget, withApiTelemetry } from "@/lib/apiOperations";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { prepareAssessmentContext } from "@/lib/learningContext";
import { assessmentResponseSchema, callLocalMl, LearningError } from "@/lib/localMl";
import { createAssessment } from "@/lib/assessments";
import { learningFlags } from "@/lib/learningEngine/flags";
import { learningEvidenceClient, loadDueReviews, loadExposureHistory, loadRecentMisses, recordServedExposures } from "@/lib/learningEvidence";
import { buildDailySlots, dailyLength, profileRecommendations } from "@/lib/dailyBlueprint";
import { loadLearningProfile, type ProfileClient } from "@/lib/learningProfile";

async function handlePOST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const budgetResponse = await operationBudget(supabase, user.id, "assessment");
  if (budgetResponse) return budgetResponse;
  try {
    const flags = learningFlags();
    const evidenceDb = flags.selection || flags.exposure ? learningEvidenceClient(supabase) : null;
    const now = new Date();
    const [context, history, misses, dueReviews] = await Promise.all([
      prepareAssessmentContext(supabase, user.id, "daily"),
      flags.selection ? loadExposureHistory(evidenceDb, user.id, now) : null,
      flags.selection ? loadRecentMisses(evidenceDb, user.id, now) : [],
      flags.selection ? loadDueReviews(evidenceDb, user.id, now) : [],
    ]);
    const difficulty = context.difficulty;
    // Flag off: 10 questions, no slots, identical request to before.
    const length = dailyLength(flags.selection);
    // With mastery fully on, slot lanes follow the V2 profile; otherwise (or if it cannot load) legacy-score lanes.
    const profile = flags.selection && flags.mastery === "on"
      ? await loadLearningProfile(supabase as unknown as ProfileClient, user.id, context, now) : null;
    const recommendations = profileRecommendations(profile);
    const blueprint = buildDailySlots({ enabled: flags.selection, skills: context.skills, misses, dueReviews, length, ...(recommendations ? { recommendations } : {}) });
    // D5: daily may bring recent items back only when nothing fresh remains (revision slot).
    const result = await callLocalMl("/assessment", { role: context.role, skills: context.skills, count: length, difficulty, ...(blueprint?.slots.length ? { slots: blueprint.slots } : {}), ...(history ? { ...history, allow_revision: true } : {}) }, assessmentResponseSchema);
    const allowed = new Set(context.skills.map((s) => s.id));
    if (result.questions.some((q) => !allowed.has(q.skill_id))) throw new LearningError("Invalid assessment skill mapping.", 502);
    const { session_id, ...session } = createAssessment(user.id, result.questions, { purpose: "daily", difficulty: result.difficulty, contextKey: context.assessmentContext });
    if (flags.exposure) await recordServedExposures(evidenceDb, user.id, session_id, "daily", result.questions);
    return NextResponse.json({
      ...session, difficulty: result.difficulty, difficultyLabel: result.difficultyLabel, model: result.model, unsupported_skills: result.unsupported_skills,
      ...(flags.exposure || flags.reports ? { session_id } : {}),
      ...(flags.selection && result.coverage ? { coverage: result.coverage } : {}),
      ...(flags.selection && result.difficulty_fallbacks ? { difficulty_fallbacks: result.difficulty_fallbacks } : {}),
      ...(blueprint && result.slot_fill ? { slot_fill: result.slot_fill } : {}),
    });
  } catch (error) {
    console.error("Daily assessment:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: error instanceof LearningError ? error.message : "Could not prepare an assessment." }, { status: error instanceof LearningError ? error.status : 500 });
  }
}

export const POST = withApiTelemetry("daily_assessment", handlePOST);
