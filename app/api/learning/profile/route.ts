import { NextResponse } from "next/server";
import { withApiTelemetry } from "@/lib/apiOperations";
import { learningFlags } from "@/lib/learningEngine/flags";
import { getLearningContext } from "@/lib/learningContext";
import { loadLearningProfile, type ProfileClient } from "@/lib/learningProfile";
import { profileGate } from "@/lib/questionReports";
import { LearningError } from "@/lib/localMl";
import { createClient } from "@/lib/supabase/server";

export const GET = withApiTelemetry("learning.profile", async () => {
  const gate = profileGate(learningFlags().mastery);
  if (!gate.allowed) return NextResponse.json({ error: "not_enabled" }, { status: 404 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const context = await getLearningContext(supabase, user.id);
    const profile = await loadLearningProfile(supabase as unknown as ProfileClient, user.id, context, new Date());
    return NextResponse.json({ mode: gate.mode, ...profile });
  } catch (error) {
    if (error instanceof LearningError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Could not load your learning profile." }, { status: 500 });
  }
});
