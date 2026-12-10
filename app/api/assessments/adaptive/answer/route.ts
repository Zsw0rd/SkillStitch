import { NextResponse } from "next/server";
import { withApiTelemetry } from "@/lib/apiOperations";
import { createClient } from "@/lib/supabase/server";
import { LearningError } from "@/lib/localMl";
import {
  AdaptiveCommitDenied, adaptiveAnswerRequestSchema, adaptiveEnabled, adaptiveErrorBody, answerAdaptiveSession, finalizeAdaptiveSession,
  isDemoClient, productionAdaptiveDeps,
} from "@/lib/adaptiveSession";
import { readBoundedText, RequestBodyError } from "@/lib/requestBody";
import { sameOrigin } from "@/lib/demo/server";

async function handlePOST(request: Request) {
  if (!adaptiveEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (isDemoClient(supabase)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  let body: unknown;
  try { body = JSON.parse(await readBoundedText(request, 2000)); }
  catch (error) { return NextResponse.json({ error: "Invalid answer." }, { status: error instanceof RequestBodyError ? error.status : 400 }); }
  const parsed = adaptiveAnswerRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid answer." }, { status: 400 });
  try {
    const deps = productionAdaptiveDeps(supabase, user);
    // {session_id, finalize: true} performs a pending idempotent commit (restore never commits).
    if ("finalize" in parsed.data) return NextResponse.json(await finalizeAdaptiveSession(deps, user.id, parsed.data.session_id));
    // Correctness is never returned per step; only the next public question or the final result.
    return NextResponse.json(await answerAdaptiveSession(deps, user.id, parsed.data));
  } catch (error) {
    if (error instanceof AdaptiveCommitDenied) return error.response;
    if (!(error instanceof LearningError)) console.error("Adaptive answer:", error instanceof Error ? error.message : "unknown");
    const { status, body: payload } = adaptiveErrorBody(error, parsed.data.session_id);
    return NextResponse.json(payload, { status });
  }
}

export const POST = withApiTelemetry("adaptive_assessment_answer", handlePOST);
