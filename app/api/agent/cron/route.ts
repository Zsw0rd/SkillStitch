import { createHash, timingSafeEqual } from "node:crypto";
import { withApiTelemetry } from "@/lib/apiOperations";
import { createAdminClient } from "@/lib/supabase/admin";
import { agentFeatureEnabled, loadRuntimeConfig } from "@/lib/agent/config";
import { agentJson } from "@/lib/agent/http";
import { runAgentWorker } from "@/lib/agent/worker";

export const maxDuration = 60;

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 24) return false;
  const supplied = request.headers.get("authorization") ?? "";
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(supplied), digest(`Bearer ${secret}`));
}

/** Shared scheduler entry point (Vercel Cron or any external scheduler). Never per-learner jobs. */
async function handleGET(request: Request) {
  if (!authorized(request)) return agentJson({ error: "unauthorized" }, 401);
  if (!agentFeatureEnabled()) return agentJson({ ok: true, skipped: "disabled" });
  const admin = createAdminClient();
  const runtime = await loadRuntimeConfig(admin);
  if (!runtime) return agentJson({ error: "Scheduler unavailable" }, 503);
  if (!runtime.enabled) return agentJson({ ok: true, skipped: "paused" });
  const sweep = await admin.rpc("vf_agent_schedule_sweep", { p_limit: 2000 }).abortSignal(AbortSignal.timeout(15000));
  if (sweep.error) return agentJson({ error: "Scheduler unavailable" }, 503);
  if (new Date().getUTCHours() === 3) await admin.rpc("vf_agent_prune").abortSignal(AbortSignal.timeout(15000));
  const report = await runAgentWorker(admin, { workerId: `cron-${Date.now().toString(36)}`, maxJobs: 50, budgetMs: 45000 });
  return agentJson({ ok: true, enqueued: sweep.data, ...report });
}

export const GET = withApiTelemetry("agent_cron", handleGET);
