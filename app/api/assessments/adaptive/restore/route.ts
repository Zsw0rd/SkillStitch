import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiTelemetry } from "@/lib/apiOperations";
import { createClient } from "@/lib/supabase/server";
import { sameOrigin } from "@/lib/demo/server";
import { LearningError } from "@/lib/localMl";
import {
  adaptiveEnabled, adaptiveErrorBody, isDemoClient, productionAdaptiveDeps, restoreAdaptiveSession,
} from "@/lib/adaptiveSession";

async function handleGET(request: Request) {
  if (!adaptiveEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (isDemoClient(supabase)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const sessionId = z.string().uuid().safeParse(new URL(request.url).searchParams.get("session_id"));
  if (!sessionId.success) return NextResponse.json({ error: "Invalid skill check." }, { status: 400 });
  try {
    // Read-only: never commits. A finished, uncommitted check returns status "pending_commit".
    return NextResponse.json(await restoreAdaptiveSession(productionAdaptiveDeps(supabase, user), user.id, sessionId.data));
  } catch (error) {
    if (!(error instanceof LearningError)) console.error("Adaptive restore:", error instanceof Error ? error.message : "unknown");
    const { status, body } = adaptiveErrorBody(error);
    return NextResponse.json(body, { status });
  }
}

export const GET = withApiTelemetry("adaptive_assessment_restore", handleGET);
