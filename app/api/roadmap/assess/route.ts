import { operationBudget, withApiTelemetry } from "@/lib/apiOperations";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getLearningContext, prepareAssessmentContext } from "@/lib/learningContext";
import { assessmentResponseSchema, callLocalMl, LearningError } from "@/lib/localMl";
import { createAssessment } from "@/lib/assessments";
import { careerAssessmentDifficulty } from "@/lib/careerCatalog";
import { loadCourseAssessmentContext } from "@/lib/assessmentSelection";
import { FOCUSED_PRACTICE_COUNT, loadFocusedPracticeSkill } from "@/lib/focusedPractice";
import { isProAssessment, requireProAccess } from "@/lib/subscriptionEntitlements";
import { learningFlags } from "@/lib/learningEngine/flags";
import { learningEvidenceClient, loadExposureHistory, recordServedExposures } from "@/lib/learningEvidence";

const inputSchema = z.object({ purpose: z.enum(["practice", "course", "skill"]), skill_id: z.string().uuid().optional(), course_id: z.string().uuid().optional(), focus_skill_id: z.string().uuid().optional() })
  .refine(value => !value.focus_skill_id || value.purpose === "practice");

async function handlePOST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const parsed = inputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid assessment request." }, { status: 400 });
  const { focus_skill_id: focusId } = parsed.data;
  if (focusId) {
    const denied = await requireProAccess(supabase, user);
    if (denied) return denied;
  }
  const budgetResponse = await operationBudget(supabase, user.id, "assessment");
  if (budgetResponse) return budgetResponse;
  try {
    const body = parsed.data;
    const flags = learningFlags();
    const evidenceDb = flags.selection || flags.exposure ? learningEvidenceClient(supabase) : null;
    const historyLoad = flags.selection ? loadExposureHistory(evidenceDb, user.id, new Date()) : null;
    const preparation = body.purpose === "practice" && !focusId
      ? await prepareAssessmentContext(supabase, user.id, "practice")
      : null;
    const [context, focus, focusScore, history] = await Promise.all([
      preparation || getLearningContext(supabase, user.id),
      focusId ? loadFocusedPracticeSkill(supabase, focusId) : null,
      focusId ? supabase.from("user_skill_scores").select("score").eq("user_id", user.id).eq("skill_id", focusId).maybeSingle() : null,
      historyLoad,
    ]);
    let skills = context.skills;
    let courseTitle = "";
    let courseId: string | undefined;
    let resourceUrl: string | undefined;
    if (focusId) {
      if (!focus) throw new LearningError("Choose a supported skill for focused practice.", 400);
      if (focusScore?.error) throw new LearningError("Could not load your knowledge score.", 503);
      skills = [{ ...focus, score: focusScore?.data ? Number(focusScore.data.score) : null, target: 70, importance: 1 }];
    } else if (body.purpose === "course") {
      if (!body.course_id) throw new LearningError("Choose a course to assess.", 400);
      const course = await loadCourseAssessmentContext(supabase, user.id, body.course_id, skills);
      skills = course.skills;
      courseTitle = course.courseTitle;
      courseId = course.courseId;
      resourceUrl = course.resourceUrl;
    } else if (body.purpose === "skill") {
      skills = skills.filter((s) => s.id === body.skill_id);
    }
    if (!skills.length) throw new LearningError("This skill is not configured for your current role.", 400);
    const suggested = preparation ? preparation.difficulty : Math.max(1, Math.ceil((skills[0].score || 0) / 20));
    const skillScore = skills[0].score;
    const difficulty = focus ? (skillScore === null || skillScore < 60 ? 1 : skillScore < 80 ? 2 : 3) : careerAssessmentDifficulty(context.level, suggested);
    if (!focusId && isProAssessment(body.purpose, difficulty)) {
      const denied = await requireProAccess(supabase, user);
      if (denied) return denied;
    }
    const result = await callLocalMl("/assessment", { skills, role: context.role, count: focus ? FOCUSED_PRACTICE_COUNT : body.purpose === "course" && difficulty < 3 ? 12 : 10, difficulty, ...(focus ? { focused: true } : {}), context: courseTitle, purpose: body.purpose === "course" ? "course" : "skill", ...(resourceUrl ? {resource_url: resourceUrl} : {}), ...(history ? { ...history, allow_revision: body.purpose === "course" } : {}) }, assessmentResponseSchema);
    const allowed = new Set(skills.map((s) => s.id));
    if (result.questions.some((q) => !allowed.has(q.skill_id))) throw new LearningError("Invalid assessment skill mapping.", 502);
    const { session_id, ...session } = createAssessment(user.id, result.questions, { purpose: body.purpose, difficulty: result.difficulty, contextKey: context.assessmentContext, ...(courseId ? { courseId } : {}), ...(focus || body.purpose !== "practice" ? { skillId: skills[0].id } : {}) });
    if (flags.exposure) await recordServedExposures(evidenceDb, user.id, session_id, body.purpose, result.questions);
    return NextResponse.json({
      ...session, difficulty: result.difficulty, difficultyLabel: result.difficultyLabel, model: result.model, unsupported_skills: result.unsupported_skills,
      ...(flags.exposure || flags.reports ? { session_id } : {}),
      ...(flags.selection && result.coverage ? { coverage: result.coverage } : {}),
      ...(flags.selection && result.difficulty_fallbacks ? { difficulty_fallbacks: result.difficulty_fallbacks } : {}),
    });
  } catch (error) {
    console.error("Assessment preparation:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: error instanceof LearningError ? error.message : "Could not prepare an assessment." }, { status: error instanceof LearningError ? error.status : 500 });
  }
}

export const POST = withApiTelemetry("roadmap_assessment", handlePOST);
