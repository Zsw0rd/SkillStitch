import type { SupabaseClient } from "@supabase/supabase-js";
import { AGENT_LIMITS, agentAllowedForUser } from "./config";
import { addDays } from "./planner";
import { AgentStoreError, generatePlan, localDate, loadActivePlan, loadAgentProfile, notify, type AgentProfile } from "./store";
import { executeTool } from "./tools";

type Job = { id: number; user_id: string | null; kind: string; payload: Record<string, unknown>; attempts: number; max_attempts: number; dedupe_key: string };
type JobOutcome = { outcome: "done" | "cancelled" | "retry" | "dead"; error?: string };

export type WorkerReport = { claimed: number; done: number; retried: number; dead: number; cancelled: number };

/** Processes a bounded batch within a time budget. Safe to run concurrently from several invocations. */
export async function runAgentWorker(admin: SupabaseClient, options: { workerId: string; maxJobs?: number; budgetMs?: number; now?: () => Date }): Promise<WorkerReport> {
  const report: WorkerReport = { claimed: 0, done: 0, retried: 0, dead: 0, cancelled: 0 };
  const deadline = Date.now() + (options.budgetMs ?? AGENT_LIMITS.inlineJobBudgetMs);
  const maxJobs = Math.min(50, options.maxJobs ?? AGENT_LIMITS.jobBatchSize);
  while (report.claimed < maxJobs && Date.now() < deadline) {
    const { data, error } = await admin.rpc("vf_agent_claim_jobs", {
      p_worker: options.workerId, p_limit: Math.min(5, maxJobs - report.claimed), p_visibility_seconds: AGENT_LIMITS.jobVisibilitySeconds,
    }).abortSignal(AbortSignal.timeout(8000));
    if (error) throw new AgentStoreError("Could not claim agent jobs.");
    const jobs = (data ?? []) as Job[];
    if (!jobs.length) break;
    for (const job of jobs) {
      report.claimed += 1;
      let result: JobOutcome;
      try { result = await processJob(admin, job, options.now?.() ?? new Date()); }
      catch (error) { result = { outcome: "retry", error: error instanceof Error ? error.message.slice(0, 200) : "Unexpected failure" }; }
      const finished = await admin.rpc("vf_agent_finish_job", { p_id: job.id, p_worker: options.workerId, p_outcome: result.outcome, p_error: result.error ?? null, p_retry_seconds: null })
        .abortSignal(AbortSignal.timeout(8000));
      if (finished.error) console.error(JSON.stringify({ event: "agent_job_finish_failed", kind: job.kind }));
      if (result.outcome === "retry") job.attempts >= job.max_attempts ? report.dead++ : report.retried++;
      else report[result.outcome === "done" ? "done" : result.outcome === "dead" ? "dead" : "cancelled"]++;
    }
  }
  return report;
}

export async function processJob(admin: SupabaseClient, job: Job, now: Date): Promise<JobOutcome> {
  if (!job.user_id) return { outcome: "dead", error: "Job has no learner" };
  if (!agentAllowedForUser(job.user_id)) return { outcome: "cancelled" };
  const profile = await loadAgentProfile(admin, job.user_id);
  if (!profile || profile.status !== "active") return { outcome: "cancelled" };
  switch (job.kind) {
    case "evidence_changed":
    case "resource_completed":
    case "practical_completed":
    case "replan":
      return replan(admin, profile, job, now);
    case "daily_check":
      return dailyCheck(admin, profile, job, now);
    case "weekly_summary":
      return weeklySummary(admin, profile, now);
    default:
      return { outcome: "dead", error: "Unknown job kind" };
  }
}

const REPLAN_REASONS: Record<string, string> = {
  evidence_changed: "Updated after new assessment results",
  resource_completed: "Updated after you completed a resource",
  practical_completed: "Updated after a practical activity",
  replan: "Updated after your settings changed",
};

/** Plan changes run through the tool registry so autonomy, approval and action history apply uniformly. */
async function replan(admin: SupabaseClient, profile: AgentProfile, job: Job, now: Date): Promise<JobOutcome> {
  const { plan } = await loadActivePlan(admin, profile.user_id);
  if (!plan && job.kind !== "replan") return { outcome: "done" };
  if (await hasPendingPlanProposal(admin, profile.user_id, now)) return { outcome: "done" };
  const evidenceDriven = job.kind !== "replan";
  const execution = await executeTool({ admin, userId: profile.user_id, profile, channel: "background", initiatedBy: "agent", now, requireApproval: evidenceDriven && profile.autonomy !== "autonomous" },
    "generate_plan", { reason: REPLAN_REASONS[job.kind] }, `job:${job.dedupe_key}`.slice(0, 160));
  if (execution.status === "failed" && /changed at the same time/.test(execution.message)) return { outcome: "retry", error: "Plan version conflict" };
  if (execution.status === "executed" && job.kind === "evidence_changed") {
    await notify(admin, profile, { kind: "plan_updated", title: "Your plan adapted to new results", body: execution.message, dedupeKey: `plan-updated:${localDate(profile.timezone, now)}` });
  }
  return { outcome: "done" };
}

async function dailyCheck(admin: SupabaseClient, profile: AgentProfile, job: Job, now: Date): Promise<JobOutcome> {
  const today = localDate(profile.timezone, now);
  const { plan, tasks } = await loadActivePlan(admin, profile.user_id);
  const missed = tasks.filter(task => task.status === "pending" && task.scheduled_date < today);
  // A plan created today already covers this daily check, including a one-day horizon.
  const stale = !plan || (plan.start_date < today && addDays(plan.start_date, plan.horizon_days - 1) <= today);
  if (!missed.length && !stale) return { outcome: "done" };
  if (!plan && !profile.last_planned_on) return { outcome: "done" };
  if (await hasPendingPlanProposal(admin, profile.user_id, now)) return { outcome: "done" };

  const execution = await executeTool({ admin, userId: profile.user_id, profile, channel: "background", initiatedBy: "agent", now },
    "generate_plan", { reason: missed.length ? `Rescheduled ${missed.length} missed activit${missed.length === 1 ? "y" : "ies"}` : "Planned the next days" }, `job:${job.dedupe_key}`.slice(0, 160));
  if (execution.status === "failed" && /changed at the same time/.test(execution.message)) return { outcome: "retry", error: "Plan version conflict" };
  if (missed.length && execution.status === "executed") {
    await notify(admin, profile, {
      kind: "tasks_missed", title: "Sage rescheduled missed activities",
      body: `${missed.length} activit${missed.length === 1 ? "y was" : "ies were"} moved without adding to your daily time. ${execution.message}`,
      dedupeKey: `missed:${today}`,
    });
  }
  return { outcome: "done" };
}

async function hasPendingPlanProposal(admin: SupabaseClient, userId: string, now: Date) {
  const { count, error } = await admin.from("agent_actions").select("id", { count: "exact", head: true })
    .eq("user_id", userId).eq("tool", "generate_plan").eq("status", "pending_approval")
    .gt("expires_at", now.toISOString()).abortSignal(AbortSignal.timeout(8000));
  if (error) throw new AgentStoreError("Could not check pending approvals.");
  return (count ?? 0) > 0;
}

/** Deterministic weekly summary. No model call, so it keeps working during provider outages. */
async function weeklySummary(admin: SupabaseClient, profile: AgentProfile, now: Date): Promise<JobOutcome> {
  if (!profile.allow_weekly_summary) return { outcome: "done" };
  const today = localDate(profile.timezone, now);
  const weekStart = addDays(today, -7);
  const [tasks, scores] = await Promise.all([
    admin.from("agent_plan_tasks").select("status,minutes,skill_name").eq("user_id", profile.user_id).gte("scheduled_date", weekStart).lt("scheduled_date", today).in("status", ["done", "skipped", "missed"]).limit(500).abortSignal(AbortSignal.timeout(8000)),
    admin.from("user_skill_scores").select("score,skills(name)").eq("user_id", profile.user_id).gte("updated_at", `${weekStart}T00:00:00Z`).limit(20).abortSignal(AbortSignal.timeout(8000)),
  ]);
  if (tasks.error || scores.error) throw new AgentStoreError("Could not build the weekly summary.");
  const rows = tasks.data ?? [];
  const done = rows.filter(task => task.status === "done");
  const minutes = done.reduce((sum, task) => sum + Number(task.minutes), 0);
  const missed = rows.filter(task => task.status !== "done").length;
  const assessed = (scores.data ?? []).map(row => (row.skills as { name?: string } | null)?.name).filter(Boolean).slice(0, 3);
  const body = rows.length || assessed.length
    ? `Last week: ${done.length} activit${done.length === 1 ? "y" : "ies"} done (${minutes} min)${missed ? `, ${missed} skipped or missed` : ""}.${assessed.length ? ` New results for ${assessed.join(", ")}.` : ""} Your plan for this week is ready.`
    : "No activity was recorded last week. A short session today keeps your streak of learning going.";
  await notify(admin, profile, { kind: "weekly_summary", title: "Your weekly learning summary", body, dedupeKey: `weekly:${today}` });
  return { outcome: "done" };
}
