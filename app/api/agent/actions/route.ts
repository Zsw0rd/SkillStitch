import { after } from "next/server";
import { z } from "zod";
import { withApiTelemetry } from "@/lib/apiOperations";
import { agentJson, agentRequest, readJson } from "@/lib/agent/http";
import { loadAgentProfile } from "@/lib/agent/store";
import { decideAction, executeTool, undoAction, type ToolContext } from "@/lib/agent/tools";
import { runAgentWorker } from "@/lib/agent/worker";

const LEARNER_TOOLS = ["generate_plan", "restore_plan", "reschedule_task", "update_task_status", "set_availability", "add_unavailable_dates", "create_goal", "update_goal"] as const;

const actionSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("tool"), tool: z.enum(LEARNER_TOOLS), args: z.record(z.string(), z.unknown()).default({}), idempotency_key: z.string().uuid() }).strict(),
  z.object({ op: z.enum(["approve", "reject", "undo"]), action_id: z.string().uuid() }).strict(),
]);

async function handlePOST(request: Request) {
  const context = await agentRequest(request, { mutation: true });
  if (context instanceof Response) return context;
  const { admin, user } = context;
  const parsed = actionSchema.safeParse(await readJson(request));
  if (!parsed.success) return agentJson({ error: "Invalid request" }, 400);
  const profile = await loadAgentProfile(admin, user.id);
  if (!profile) return agentJson({ error: "Turn on Sage first." }, 409);

  const ctx: ToolContext = { admin, userId: user.id, profile, channel: "control_centre", initiatedBy: "user" };
  const body = parsed.data;
  const execution = body.op === "tool"
    ? await executeTool(ctx, body.tool, body.args, `ui:${body.idempotency_key}`)
    : body.op === "undo" ? await undoAction(ctx, body.action_id) : await decideAction(ctx, body.action_id, body.op);

  after(() => runAgentWorker(admin, { workerId: `inline-${Math.floor(Date.now() / 60000)}`, maxJobs: 3, budgetMs: 6000 }).catch(() => undefined));
  const status = execution.status === "executed" || execution.status === "pending_approval" ? 200 : execution.status === "rejected" ? 422 : 409;
  return agentJson({ ...execution, data: undefined }, status);
}

export const POST = withApiTelemetry("agent_actions", handlePOST);
