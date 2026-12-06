import type { SupabaseClient } from "@supabase/supabase-js";
import { getLearningContext } from "../learningContext";
import { hasKnowledgeCoverage } from "../careerCatalog";
import { planLearning, addDays } from "./planner";
import type { ExistingTask, IsoDate, PlannerInput, PlannerResource } from "./plannerTypes";

export type AgentProfile = {
  user_id: string;
  status: "active" | "paused" | "disabled";
  paused_until: string | null;
  autonomy: "suggest" | "assist" | "autonomous";
  allow_auto_reschedule: boolean;
  allow_notifications: boolean;
  allow_llm_tools: boolean;
  allow_weekly_summary: boolean;
  timezone: string;
  minutes_by_weekday: number[];
  max_session_minutes: number;
  horizon_days: number;
  last_planned_on: string | null;
  revision: number;
};

export type PlanTaskRow = {
  id: string;
  plan_id: string;
  task_key: string;
  kind: ExistingTask["kind"];
  skill_id: string | null;
  skill_name: string;
  resource_id: string | null;
  title: string;
  scheduled_date: IsoDate;
  minutes: number;
  priority: number;
  reason: string;
  status: ExistingTask["status"];
  reschedule_count: number;
  carried_from_task_id: string | null;
};

export type ActivePlan = { id: string; version: number; start_date: IsoDate; horizon_days: number; summary: Record<string, unknown>; reason: string; created_at: string };

export const PROFILE_COLUMNS = "user_id,status,paused_until,autonomy,allow_auto_reschedule,allow_notifications,allow_llm_tools,allow_weekly_summary,timezone,minutes_by_weekday,max_session_minutes,horizon_days,last_planned_on,revision";
export const TASK_COLUMNS = "id,plan_id,task_key,kind,skill_id,skill_name,resource_id,title,scheduled_date,minutes,priority,reason,status,reschedule_count,carried_from_task_id";
const PLAN_COLUMNS = "id,version,start_date,horizon_days,summary,reason,created_at";
const timeout = () => AbortSignal.timeout(8000);

export class AgentStoreError extends Error {
  constructor(message: string, readonly status = 500) { super(message); }
}

export function isValidTimezone(timezone: string) {
  if (!/^[A-Za-z0-9_+\-/]{1,64}$/.test(timezone)) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }); return true; } catch { return false; }
}

export function localDate(timezone: string, now = new Date()): IsoDate {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: isValidTimezone(timezone) ? timezone : "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export async function loadAgentProfile(admin: SupabaseClient, userId: string): Promise<AgentProfile | null> {
  const { data, error } = await admin.from("agent_profiles").select(PROFILE_COLUMNS).eq("user_id", userId).abortSignal(timeout()).maybeSingle();
  if (error) throw new AgentStoreError("Could not load Sage settings.");
  return data as AgentProfile | null;
}

export async function ensureAgentProfile(admin: SupabaseClient, userId: string, timezone?: string): Promise<AgentProfile> {
  const existing = await loadAgentProfile(admin, userId);
  if (existing) return existing;
  const { error } = await admin.from("agent_profiles")
    .upsert({ user_id: userId, timezone: timezone && isValidTimezone(timezone) ? timezone : "UTC" }, { onConflict: "user_id", ignoreDuplicates: true })
    .abortSignal(timeout());
  if (error) throw new AgentStoreError("Could not start Sage for this account.");
  const created = await loadAgentProfile(admin, userId);
  if (!created) throw new AgentStoreError("Could not start Sage for this account.");
  return created;
}

export async function loadActivePlan(admin: SupabaseClient, userId: string): Promise<{ plan: ActivePlan | null; tasks: PlanTaskRow[] }> {
  const { data: plan, error } = await admin.from("agent_plans").select(PLAN_COLUMNS)
    .eq("user_id", userId).eq("status", "active").abortSignal(timeout()).maybeSingle();
  if (error) throw new AgentStoreError("Could not load your learning plan.");
  if (!plan) return { plan: null, tasks: [] };
  const { data: tasks, error: taskError } = await admin.from("agent_plan_tasks").select(TASK_COLUMNS)
    .eq("user_id", userId).eq("plan_id", plan.id).order("scheduled_date").order("priority", { ascending: false }).limit(200).abortSignal(timeout());
  if (taskError) throw new AgentStoreError("Could not load your learning plan.");
  return { plan: plan as ActivePlan, tasks: (tasks ?? []) as PlanTaskRow[] };
}

/** Blackout dates come from structured temporary constraints, clipped to the planning horizon. */
async function loadBlackoutDates(admin: SupabaseClient, userId: string, today: IsoDate, horizon: number): Promise<IsoDate[]> {
  const end = addDays(today, horizon - 1);
  const { data, error } = await admin.from("agent_memory").select("starts_on,ends_on")
    .eq("user_id", userId).eq("kind", "constraint").lte("starts_on", end).gte("ends_on", today).limit(40).abortSignal(timeout());
  if (error) throw new AgentStoreError("Could not load your availability.");
  const dates = new Set<IsoDate>();
  for (const row of data ?? []) {
    for (let date = row.starts_on < today ? today : row.starts_on; date <= row.ends_on && date <= end; date = addDays(date, 1)) dates.add(date);
  }
  return [...dates].sort();
}

export async function buildPlannerInput(admin: SupabaseClient, userId: string, profile: AgentProfile, today: IsoDate, existing: PlanTaskRow[]): Promise<PlannerInput> {
  const context = await getLearningContext(admin as never, userId);
  const skillIds = context.skills.map(skill => skill.id);
  const [deps, courses, evidence, goals, blackoutDates] = await Promise.all([
    admin.from("skill_dependencies").select("prerequisite_skill_id,dependent_skill_id").in("dependent_skill_id", skillIds).abortSignal(timeout()),
    admin.from("roadmap_courses").select("id,skill_id,title,url,estimated_hours,completed,sort_order").eq("user_id", userId).in("skill_id", skillIds).limit(300).abortSignal(timeout()),
    admin.from("user_skill_scores").select("skill_id,updated_at").eq("user_id", userId).in("skill_id", skillIds).abortSignal(timeout()),
    admin.from("agent_goals").select("target_date").eq("user_id", userId).eq("status", "active").not("target_date", "is", null).order("target_date").limit(1).abortSignal(timeout()),
    loadBlackoutDates(admin, userId, today, profile.horizon_days),
  ]);
  if (deps.error || courses.error || evidence.error || goals.error) throw new AgentStoreError("Could not load learning data for planning.");
  const assessedOn = new Map((evidence.data ?? []).map(row => [row.skill_id as string, row.updated_at ? localDate(profile.timezone, new Date(row.updated_at)) : null]));
  const resources: PlannerResource[] = (courses.data ?? []).map(course => ({
    id: course.id, skillId: course.skill_id, title: String(course.title).slice(0, 160), url: course.url ?? null,
    minutes: course.estimated_hours == null ? null : Math.round(Number(course.estimated_hours) * 60),
    completed: Boolean(course.completed), sortOrder: Number(course.sort_order ?? 0),
  }));
  const weekdays = profile.minutes_by_weekday.slice(0, 7).map(Number);
  return {
    today,
    horizonDays: profile.horizon_days,
    level: context.level,
    goalDeadline: goals.data?.[0]?.target_date ?? null,
    skills: context.skills.map(skill => ({
      id: skill.id, name: skill.name, score: skill.score, target: skill.target, importance: skill.importance,
      assessable: hasKnowledgeCoverage(skill.name), lastAssessedOn: assessedOn.get(skill.id) ?? null,
    })),
    dependencies: deps.data ?? [],
    resources,
    availability: {
      minutesByWeekday: weekdays as PlannerInput["availability"]["minutesByWeekday"],
      maxSessionMinutes: profile.max_session_minutes,
      blackoutDates,
    },
    existingTasks: existing.map(task => ({
      id: task.id, kind: task.kind, skillId: task.skill_id ?? "", resourceId: task.resource_id, scheduledDate: task.scheduled_date,
      minutes: task.minutes, status: task.status, rescheduleCount: task.reschedule_count,
    })),
  };
}

export type GeneratePlanResult =
  | { ok: true; planId: string; version: number; previousPlanId: string | null; taskCount: number; totalMinutes: number; notes: string[] }
  | { ok: false; reason: "conflict" | "no_track" };

/** Deterministic: no model call. The RPC enforces ownership of every referenced resource and carried task. */
export async function generatePlan(admin: SupabaseClient, userId: string, profile: AgentProfile, options: { createdBy: "user" | "agent" | "system"; reason: string; actionId?: string | null; now?: Date }): Promise<GeneratePlanResult> {
  const today = localDate(profile.timezone, options.now);
  const { plan, tasks } = await loadActivePlan(admin, userId);
  let input: PlannerInput;
  try { input = await buildPlannerInput(admin, userId, profile, today, tasks); }
  catch (error) {
    if (error instanceof Error && "status" in error && (error as { status: number }).status === 400) return { ok: false, reason: "no_track" };
    throw error;
  }
  const output = planLearning(input);
  const { data, error } = await admin.rpc("vf_agent_replace_plan", {
    p_user_id: userId, p_expected_version: plan?.version ?? 0, p_start_date: today, p_horizon_days: profile.horizon_days,
    p_summary: output.summary, p_reason: options.reason.slice(0, 300), p_created_by: options.createdBy,
    p_tasks: output.tasks.map(task => ({
      key: task.key, kind: task.kind, skill_id: task.skillId, skill_name: task.skillName.slice(0, 120), resource_id: task.resourceId,
      title: task.title.slice(0, 200), scheduled_date: task.scheduledDate, minutes: task.minutes, priority: task.priority,
      reason: task.reason.slice(0, 300), reschedule_count: task.rescheduleCount, carried_from_task_id: task.carriedFromTaskId,
    })),
    p_dropped: output.droppedTaskIds, p_carried: output.carriedTaskIds, p_action_id: options.actionId ?? null,
  }).abortSignal(timeout());
  if (error) throw new AgentStoreError("Could not save your learning plan.");
  if (!data?.ok) return { ok: false, reason: "conflict" };
  return { ok: true, planId: data.plan_id, version: data.version, previousPlanId: plan?.id ?? null, taskCount: output.tasks.length, totalMinutes: output.summary.totalMinutes, notes: output.summary.notes };
}

/** Re-activates an earlier plan version as a new version (history is never rewritten). */
export async function restorePlan(admin: SupabaseClient, userId: string, profile: AgentProfile, sourcePlanId: string, options: { createdBy: "user" | "agent" | "system"; actionId?: string | null; now?: Date }) {
  const today = localDate(profile.timezone, options.now);
  const [{ plan }, source] = await Promise.all([
    loadActivePlan(admin, userId),
    admin.from("agent_plan_tasks").select(TASK_COLUMNS).eq("user_id", userId).eq("plan_id", sourcePlanId).gte("scheduled_date", today).limit(60).abortSignal(timeout()),
  ]);
  if (source.error) throw new AgentStoreError("Could not load the earlier plan.");
  const horizon = profile.horizon_days;
  const last = addDays(today, horizon - 1);
  const rows = ((source.data ?? []) as PlanTaskRow[]).filter(task => task.scheduled_date <= last && task.status !== "done");
  const { data, error } = await admin.rpc("vf_agent_replace_plan", {
    p_user_id: userId, p_expected_version: plan?.version ?? 0, p_start_date: today, p_horizon_days: horizon,
    p_summary: { restoredFrom: sourcePlanId, totalMinutes: rows.reduce((sum, task) => sum + task.minutes, 0) },
    p_reason: "Restored an earlier plan", p_created_by: options.createdBy,
    p_tasks: rows.map(task => ({
      key: task.task_key, kind: task.kind, skill_id: task.skill_id, skill_name: task.skill_name, resource_id: task.resource_id,
      title: task.title, scheduled_date: task.scheduled_date, minutes: task.minutes, priority: task.priority, reason: task.reason,
      reschedule_count: task.reschedule_count, carried_from_task_id: null,
    })),
    p_dropped: [], p_carried: [], p_action_id: options.actionId ?? null,
  }).abortSignal(timeout());
  if (error) throw new AgentStoreError("Could not restore the earlier plan.");
  if (!data?.ok) return { ok: false as const, reason: "conflict" as const };
  return { ok: true as const, planId: data.plan_id as string, version: data.version as number, previousPlanId: plan?.id ?? null };
}

export async function notify(admin: SupabaseClient, profile: AgentProfile, notification: { kind: string; title: string; body: string; link?: string; dedupeKey: string }) {
  if (!profile.allow_notifications) return;
  await admin.from("agent_notifications").upsert({
    user_id: profile.user_id, kind: notification.kind, title: notification.title.slice(0, 120), body: notification.body.slice(0, 600),
    link: notification.link ?? "/agent", dedupe_key: notification.dedupeKey.slice(0, 160),
  }, { onConflict: "user_id,dedupe_key", ignoreDuplicates: true }).abortSignal(timeout());
}
