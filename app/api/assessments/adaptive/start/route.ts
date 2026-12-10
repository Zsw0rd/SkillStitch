import { NextResponse } from "next/server";
import { operationBudget, withApiTelemetry } from "@/lib/apiOperations";
import { createClient } from "@/lib/supabase/server";
import { getLearningContext } from "@/lib/learningContext";
import { careerAssessmentDifficulty } from "@/lib/careerCatalog";
import { assessmentPoolResponseSchema, callLocalMl, LearningError } from "@/lib/localMl";
import { loadExposureHistory } from "@/lib/learningEvidence";
import { getProFeatureAccess, isProAssessment, requireProAccess } from "@/lib/subscriptionEntitlements";
import {
  ADAPTIVE_POOL_REQUEST_LIMIT, adaptiveEnabled, adaptiveErrorBody, adaptiveStartSchema, isDemoClient,
  loadAdaptivePrior, productionAdaptiveDeps, startAdaptiveSession,
} from "@/lib/adaptiveSession";
import { readBoundedText, RequestBodyError } from "@/lib/requestBody";
import { sameOrigin } from "@/lib/demo/server";

/** Free skill checks are served at levels 1-2, exactly like the fixed-form skill check. */
const FREE_MAX_LEVEL = 2;

async function handlePOST(request: Request) {
  if (!adaptiveEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (isDemoClient(supabase)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  let body: unknown;
  try { body = JSON.parse(await readBoundedText(request, 2000)); }
  catch (error) { return NextResponse.json({ error: "Invalid skill check request." }, { status: error instanceof RequestBodyError ? error.status : 400 }); }
  const parsed = adaptiveStartSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid skill check request." }, { status: 400 });
  const budget = await operationBudget(supabase, user.id, "assessment");
  if (budget) return budget;
  try {
    const context = await getLearningContext(supabase, user.id);
    const skill = context.skills.find(s => s.id === parsed.data.skill_id);
    if (!skill) throw new LearningError("This skill is not configured for your current role.", 400);
    // Same gate as POST /api/roadmap/assess for purpose "skill".
    const nominal = careerAssessmentDifficulty(context.level, Math.max(1, Math.ceil((skill.score || 0) / 20)));
    let maxLevel = 5;
    if (isProAssessment("skill", nominal)) {
      const denied = await requireProAccess(supabase, user);
      if (denied) return denied;
    } else {
      const access = await getProFeatureAccess(supabase, user);
      if (access === "unavailable") return NextResponse.json(
        { error: "Could not check your plan. Please try again shortly.", code: "subscription_unavailable" },
        { status: 503, headers: { "Retry-After": "30" } },
      );
      // Free learners keep the fixed-form skill check's level range; StitchUp unlocks all levels.
      if (access !== "available") maxLevel = FREE_MAX_LEVEL;
    }
    const deps = productionAdaptiveDeps(supabase, user);
    const now = new Date();
    const [history, prior] = await Promise.all([
      loadExposureHistory(deps.db, user.id, now),
      loadAdaptivePrior(supabase, user.id, skill.id, context.level, skill.score, now),
    ]);
    const pool = await callLocalMl("/assessment/pool", {
      skill, role: context.role, ...history, limit: ADAPTIVE_POOL_REQUEST_LIMIT, max_level: maxLevel,
    }, assessmentPoolResponseSchema);
    if (pool.skill_id !== skill.id) throw new LearningError("Invalid assessment skill mapping.", 502);
    const started = await startAdaptiveSession(deps, {
      userId: user.id, skill: { id: skill.id, name: skill.name }, careerLevel: context.level, contextKey: context.assessmentContext,
      prior, pool: pool.questions, maxLevel,
    });
    return NextResponse.json({ ...started, levels_available: pool.levels_available, prior_source: prior.source });
  } catch (error) {
    if (!(error instanceof LearningError)) console.error("Adaptive start:", error instanceof Error ? error.message : "unknown");
    const { status, body: payload } = adaptiveErrorBody(error);
    return NextResponse.json(payload, { status });
  }
}

export const POST = withApiTelemetry("adaptive_assessment_start", handlePOST);
