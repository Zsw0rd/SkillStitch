import { z } from "zod";
import { withApiTelemetry } from "@/lib/apiOperations";
import { agentJson, agentRequest, readJson } from "@/lib/agent/http";

const schema = z.union([
  z.object({ op: z.literal("read"), ids: z.array(z.string().uuid()).min(1).max(50) }).strict(),
  z.object({ op: z.literal("read_all") }).strict(),
]);

async function handlePOST(request: Request) {
  const context = await agentRequest(request, { mutation: true });
  if (context instanceof Response) return context;
  const { admin, user } = context;
  const parsed = schema.safeParse(await readJson(request));
  if (!parsed.success) return agentJson({ error: "Invalid request" }, 400);
  let query = admin.from("agent_notifications").update({ read_at: new Date().toISOString() }).eq("user_id", user.id).is("read_at", null);
  if (parsed.data.op === "read") query = query.in("id", parsed.data.ids);
  const { error } = await query.abortSignal(AbortSignal.timeout(8000));
  if (error) return agentJson({ error: "Could not update notifications." }, 500);
  return agentJson({ ok: true });
}

export const POST = withApiTelemetry("agent_notifications", handlePOST);
