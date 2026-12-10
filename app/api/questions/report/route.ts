import { NextResponse } from "next/server";
import { withApiTelemetry } from "@/lib/apiOperations";
import { learningFlags } from "@/lib/learningEngine/flags";
import { reportBodySchema } from "@/lib/questionReports";
import { readBoundedText, RequestBodyError } from "@/lib/requestBody";
import { createClient } from "@/lib/supabase/server";

export const POST = withApiTelemetry("questions.report", async (request) => {
  if (!learningFlags().reports) return NextResponse.json({ error: "not_enabled" }, { status: 404 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let raw: unknown;
  try { raw = JSON.parse(await readBoundedText(request, 4096)); }
  catch (error) {
    if (error instanceof RequestBodyError) return NextResponse.json({ error: "Report is too large." }, { status: error.status });
    return NextResponse.json({ error: "Invalid report." }, { status: 400 });
  }
  const parsed = reportBodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "Invalid report." }, { status: 400 });
  const { question_id, question_version, session_id, reason, details } = parsed.data;
  const { error } = await supabase.from("question_reports").insert({
    user_id: user.id, question_id, question_version, reason,
    ...(session_id ? { session_id } : {}), ...(details ? { details } : {}),
  });
  if (!error) return NextResponse.json({ status: "reported" }, { status: 201 });
  const code = (error as { code?: string }).code;
  if (code === "23505") return NextResponse.json({ status: "already_reported" });
  if (code === "54000") return NextResponse.json({ error: "You have reached the daily report limit. Try again tomorrow." }, { status: 429 });
  return NextResponse.json({ error: "We couldn't send your report. Please try again." }, { status: 503 });
});
