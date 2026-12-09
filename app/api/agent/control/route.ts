import { after } from "next/server";
import { z } from "zod";
import { withApiTelemetry } from "@/lib/apiOperations";
import { agentJson, agentRequest, readJson } from "@/lib/agent/http";
import { ensureAgentProfile, isValidTimezone, loadAgentProfile } from "@/lib/agent/store";
import { runAgentWorker } from "@/lib/agent/worker";
import { learnerTermsAccepted } from "@/lib/legalAccount";

const minutes = z.number().int().min(0).max(480);
const timezone = z.string().max(64).refine(isValidTimezone, "Unsupported timezone");

const controlSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("enable"), timezone: timezone.optional() }).strict(),
  z.object({ op: z.literal("pause"), days: z.number().int().min(1).max(30).optional() }).strict(),
  z.object({ op: z.literal("resume") }).strict(),
  z.object({ op: z.literal("disable") }).strict(),
  z.object({
    op: z.literal("settings"),
    autonomy: z.enum(["suggest", "assist", "autonomous"]).optional(),
    allow_auto_reschedule: z.boolean().optional(),
    allow_notifications: z.boolean().optional(),
    allow_llm_tools: z.boolean().optional(),
    allow_weekly_summary: z.boolean().optional(),
    timezone: timezone.optional(),
    minutes_by_weekday: z.tuple([minutes, minutes, minutes, minutes, minutes, minutes, minutes]).optional(),
    max_session_minutes: z.number().int().min(10).max(180).optional(),
    horizon_days: z.number().int().min(1).max(14).optional(),
  }).strict(),
  z.object({ op: z.literal("forget_constraint"), memory_id: z.string().uuid() }).strict(),
]);

const PLAN_INPUTS = ["timezone", "minutes_by_weekday", "max_session_minutes", "horizon_days"] as const;

async function handlePOST(request: Request) {
  const context = await agentRequest(request, { mutation: true });
  if (context instanceof Response) return context;
  const { session, admin, user } = context;
  const parsed = controlSchema.safeParse(await readJson(request));
  if (!parsed.success) return agentJson({ error: "Invalid request" }, 400);
  const body = parsed.data;
  if (body.op !== "pause" && body.op !== "disable" && body.op !== "forget_constraint") {
    const accepted = await learnerTermsAccepted(session, user.id).catch(() => null);
    if (accepted === null) return agentJson({ error: "Terms status is temporarily unavailable." }, 503);
    if (!accepted) return agentJson({ error: "Accept the current learner terms to enable or change Sage.", code: "terms_required" }, 403);
  }
  const signal = AbortSignal.timeout(8000);
  let replan = false;

  if (body.op === "enable") {
    await ensureAgentProfile(admin, user.id, body.timezone);
    const { error } = await admin.from("agent_profiles").update({ status: "active", paused_until: null }).eq("user_id", user.id).abortSignal(signal);
    if (error) return agentJson({ error: "Could not turn on Sage." }, 500);
    replan = true;
  } else {
    const profile = await loadAgentProfile(admin, user.id);
    if (!profile) return agentJson({ error: "Turn on Sage first." }, 409);
    let update: Record<string, unknown> | null = null;
    if (body.op === "pause") update = { status: "paused", paused_until: body.days ? new Date(Date.now() + body.days * 86400000).toISOString() : null };
    if (body.op === "resume") update = { status: "active", paused_until: null };
    if (body.op === "disable") update = { status: "disabled", paused_until: null };
    if (body.op === "settings") {
      const { op: _op, ...settings } = body;
      update = Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined));
      if (!Object.keys(update).length) return agentJson({ error: "Nothing to change" }, 400);
      replan = PLAN_INPUTS.some(key => key in update!);
    }
    if (body.op === "forget_constraint") {
      const { error } = await admin.from("agent_memory").delete().eq("user_id", user.id).eq("id", body.memory_id).abortSignal(signal);
      if (error) return agentJson({ error: "Could not remove that constraint." }, 500);
      replan = await learnerTermsAccepted(session, user.id).catch(() => false);
    } else if (update) {
      const { error } = await admin.from("agent_profiles").update(update).eq("user_id", user.id).abortSignal(signal);
      if (error) return agentJson({ error: "Could not save Sage settings." }, 500);
    }
    if (body.op === "disable") {
      await admin.from("agent_jobs").update({ status: "cancelled", finished_at: new Date().toISOString() }).eq("user_id", user.id).eq("status", "queued").abortSignal(signal);
    }
  }

  if (replan) {
    const minute = Math.floor(Date.now() / 60000);
    await admin.rpc("vf_agent_enqueue", { p_user_id: user.id, p_kind: "replan", p_dedupe_key: `replan:${user.id}:${minute}`, p_payload: { reason: body.op }, p_delay_seconds: 0 }).abortSignal(signal);
    after(() => runAgentWorker(admin, { workerId: `inline-${minute}`, maxJobs: 3, budgetMs: 6000 }).catch(() => undefined));
  }
  return agentJson({ ok: true, profile: await loadAgentProfile(admin, user.id) });
}

export const POST = withApiTelemetry("agent_control", handlePOST);
