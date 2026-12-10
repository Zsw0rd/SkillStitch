import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import coverage from "@/lib/generated/content-coverage.json";
import { ROW_LIMIT, WINDOW_DAYS, buildContentQualityPayload, contentQualityStaffGate, type ExposureRow, type ReportRow } from "@/lib/contentQuality";

const headers = { "Cache-Control": "private, no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });

export async function GET() {
  const session = await createClient();
  const { data: { user } } = await session.auth.getUser();
  const { data: staff } = user ? await session.from("admin_users").select("admin_role").eq("id", user.id).maybeSingle() : { data: null };
  const gate = contentQualityStaffGate(user, staff?.admin_role);
  if (!gate.ok) return json({ error: gate.status === 401 ? "unauthorized" : "forbidden" }, gate.status);

  let admin;
  try { admin = createAdminClient(); } catch { return json({ error: "Content quality is temporarily unavailable." }, 503); }
  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();
  const [exposures, reports] = await Promise.all([
    admin.from("question_exposures").select("user_id,question_id,served_at,answered_at,selected_index,is_correct")
      .gte("served_at", since).order("served_at", { ascending: false }).limit(ROW_LIMIT),
    // Deliberately no user_id or details columns: reports are reported by question and reason only.
    session.from("question_reports").select("id,question_id,reason,status,created_at").eq("status", "open").order("created_at", { ascending: false }).limit(500),
  ]);
  if (exposures.error || reports.error) return json({ error: "Could not load content quality data." }, 502);
  const rows = (exposures.data || []) as ExposureRow[];
  return json(buildContentQualityPayload({ coverage, exposures: rows, reports: (reports.data || []) as ReportRow[], truncated: rows.length >= ROW_LIMIT }));
}
