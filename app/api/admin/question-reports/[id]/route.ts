import { createClient } from "@/lib/supabase/server";
import { sameOriginRequest } from "@/lib/auth/recovery";
import { contentQualityStaffGate, parseTriageStatus } from "@/lib/contentQuality";

const headers = { "Cache-Control": "private, no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOriginRequest(request)) return json({ error: "Invalid origin" }, 403);
  const { id } = await params;
  if (!UUID.test(id)) return json({ error: "Invalid report id" }, 400);
  const session = await createClient();
  const { data: { user } } = await session.auth.getUser();
  const { data: staff } = user ? await session.from("admin_users").select("admin_role").eq("id", user.id).maybeSingle() : { data: null };
  const gate = contentQualityStaffGate(user, staff?.admin_role);
  if (!gate.ok || !user) return json({ error: gate.ok ? "unauthorized" : gate.status === 401 ? "unauthorized" : "forbidden" }, gate.ok ? 401 : gate.status);
  let body: unknown;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const status = parseTriageStatus((body as { status?: unknown } | null)?.status);
  if (!status) return json({ error: "status must be triaged, resolved or rejected" }, 400);
  // The staff member's own client: the migration's question_reports_staff_triage policy is the enforcement point.
  const { data, error } = await session.from("question_reports")
    .update({ status, reviewed_by: user.id, reviewed_at: new Date().toISOString() })
    .eq("id", id).select("id,status,reviewed_at").maybeSingle();
  if (error) return json({ error: "Could not update the report." }, 502);
  if (!data) return json({ error: "Report not found" }, 404);
  return json({ report: data });
}
