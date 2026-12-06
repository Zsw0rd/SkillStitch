import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AGENT_LIMITS } from "./config";
import { addDays } from "./planner";
import { generatePlan, localDate, loadActivePlan, notify, restorePlan, type AgentProfile } from "./store";

export type ToolChannel = "chat" | "control_centre" | "background";
export type ToolInitiator = "user" | "agent" | "system";

export type ToolContext = {
  admin: SupabaseClient;
  /** Always the server-verified auth user id. Never taken from model output or request bodies. */
  userId: string;
  profile: AgentProfile;
  channel: ToolChannel;
  initiatedBy: ToolInitiator;
  /** Callers may tighten (never loosen) the policy, e.g. evidence-driven replans in "assist" mode. */
  requireApproval?: boolean;
  /** Titles from the learner's scoped planning context, for reviewing proposed changes. */
  proposalTitles?: ReadonlyMap<string, string>;
  now?: Date;
};

export type ToolOutcome = { ok: boolean; message: string; data?: Record<string, unknown>; undo?: Record<string, unknown> };

type ToolDefinition<A> = {
  name: string;
  kind: "read" | "write";
  /** Major changes always need explicit approval unless the learner made them directly in the control centre. */
  major: boolean;
  schema: z.ZodType<A>;
  summarize: (args: A) => string;
  execute: (ctx: ToolContext, args: A, actionId: string | null) => Promise<ToolOutcome>;
  undo?: (ctx: ToolContext, undo: Record<string, unknown>) => Promise<ToolOutcome>;
};

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value), "Invalid date");
const uuid = z.string().uuid();
const timeout = () => AbortSignal.timeout(8000);

function define<A>(definition: ToolDefinition<A>) { return definition as ToolDefinition<unknown>; }

const getTodayPlan = define({
  name: "get_today_plan", kind: "read", major: false,
  schema: z.object({}).strict(),
  summarize: () => "Read today's plan",
  async execute(ctx) {
    const today = localDate(ctx.profile.timezone, ctx.now);
    const { plan, tasks } = await loadActivePlan(ctx.admin, ctx.userId);
    if (!plan) return { ok: true, message: "You don't have a plan yet.", data: { tasks: [] } };
    const todays = tasks.filter(task => task.scheduled_date === today && task.status !== "cancelled");
    return { ok: true, message: todays.length ? `${todays.length} activit${todays.length === 1 ? "y" : "ies"} planned today.` : "Nothing is planned for today.", data: { today, tasks: todays.map(task => ({ id: task.id, title: task.title, minutes: task.minutes, status: task.status, kind: task.kind, reason: task.reason })) } };
  },
});

const explainPlan = define({
  name: "explain_plan", kind: "read", major: false,
  schema: z.object({}).strict(),
  summarize: () => "Explain the current plan",
  async execute(ctx) {
    const { plan, tasks } = await loadActivePlan(ctx.admin, ctx.userId);
    if (!plan) return { ok: true, message: "You don't have a plan yet." };
    const pending = tasks.filter(task => task.status === "pending");
    const skills = [...new Set(pending.map(task => task.skill_name))].slice(0, 3);
    const notes = Array.isArray(plan.summary?.notes) ? (plan.summary.notes as unknown[]).filter((note): note is string => typeof note === "string").slice(0, 3) : [];
    return { ok: true, message: `Plan v${plan.version} focuses on ${skills.join(", ") || "your current skills"} with ${pending.reduce((sum, task) => sum + task.minutes, 0)} minutes still to do.${notes.length ? ` ${notes.join(" ")}` : ""}`, data: { version: plan.version, reason: plan.reason } };
  },
});

const generatePlanTool = define({
  name: "generate_plan", kind: "write", major: false,
  schema: z.object({ reason: z.string().trim().min(1).max(200).optional() }).strict(),
  summarize: () => "Rebuild your learning plan",
  async execute(ctx, args: { reason?: string }, actionId) {
    const result = await generatePlan(ctx.admin, ctx.userId, ctx.profile, { createdBy: ctx.initiatedBy, reason: args.reason ?? (ctx.initiatedBy === "user" ? "Requested by you" : "Updated by Sage"), actionId, now: ctx.now });
    if (!result.ok) return { ok: false, message: result.reason === "no_track" ? "Choose a learning track in your profile first." : "Your plan changed at the same time. Please try again." };
    return {
      ok: true,
      message: `Plan v${result.version} is ready: ${result.taskCount} activities, ${result.totalMinutes} minutes.${result.notes.length ? ` ${result.notes.slice(0, 2).join(" ")}` : ""}`,
      data: { version: result.version },
      undo: result.previousPlanId ? { restore_plan_id: result.previousPlanId } : undefined,
    };
  },
  async undo(ctx, undo) {
    const planId = uuid.safeParse(undo.restore_plan_id);
    if (!planId.success) return { ok: false, message: "This change cannot be undone." };
    const result = await restorePlan(ctx.admin, ctx.userId, ctx.profile, planId.data, { createdBy: "user", now: ctx.now });
    return result.ok ? { ok: true, message: `Restored your earlier plan as v${result.version}.` } : { ok: false, message: "Your plan changed since then. Please try again." };
  },
});

const restorePlanTool = define({
  name: "restore_plan", kind: "write", major: false,
  schema: z.object({ plan_id: uuid }).strict(),
  summarize: () => "Restore an earlier plan version",
  async execute(ctx, args: { plan_id: string }, actionId) {
    const { data, error } = await ctx.admin.from("agent_plans").select("id").eq("user_id", ctx.userId).eq("id", args.plan_id).abortSignal(timeout()).maybeSingle();
    if (error || !data) return { ok: false, message: "That plan version was not found." };
    const result = await restorePlan(ctx.admin, ctx.userId, ctx.profile, args.plan_id, { createdBy: ctx.initiatedBy, actionId, now: ctx.now });
    if (!result.ok) return { ok: false, message: "Your plan changed at the same time. Please try again." };
    return { ok: true, message: `Restored as plan v${result.version}.`, undo: result.previousPlanId ? { restore_plan_id: result.previousPlanId } : undefined };
  },
  undo: (ctx, undo) => generatePlanTool.undo!(ctx, undo),
});

const rescheduleTask = define({
  name: "reschedule_task", kind: "write", major: false,
  schema: z.object({ task_id: uuid, date: isoDate }).strict(),
  summarize: (args: { date: string }) => `Move an activity to ${args.date}`,
  async execute(ctx, args: { task_id: string; date: string }) {
    const today = localDate(ctx.profile.timezone, ctx.now);
    if (args.date < today || args.date > addDays(today, 13)) return { ok: false, message: "Choose a date within the next two weeks." };
    const { data: task, error } = await ctx.admin.from("agent_plan_tasks").select("scheduled_date,title").eq("user_id", ctx.userId).eq("id", args.task_id).abortSignal(timeout()).maybeSingle();
    if (error || !task) return { ok: false, message: "That activity was not found." };
    const { data, error: moveError } = await ctx.admin.rpc("vf_agent_move_task", { p_user_id: ctx.userId, p_task_id: args.task_id, p_date: args.date, p_expected_date: task.scheduled_date }).abortSignal(timeout());
    if (moveError || !data?.ok) return { ok: false, message: "Only pending activities in your current plan can be moved." };
    return { ok: true, message: `Moved "${task.title}" to ${args.date}.`, undo: { task_id: args.task_id, from: args.date, to: task.scheduled_date } };
  },
  async undo(ctx, undo) {
    const parsed = z.object({ task_id: uuid, from: isoDate, to: isoDate }).safeParse(undo);
    if (!parsed.success) return { ok: false, message: "This change cannot be undone." };
    const { data, error } = await ctx.admin.rpc("vf_agent_move_task", { p_user_id: ctx.userId, p_task_id: parsed.data.task_id, p_date: parsed.data.to, p_expected_date: parsed.data.from }).abortSignal(timeout());
    return !error && data?.ok ? { ok: true, message: "Moved the activity back." } : { ok: false, message: "The activity has changed since then." };
  },
});

const setTaskStatus = define({
  name: "update_task_status", kind: "write", major: false,
  schema: z.object({ task_id: uuid, status: z.enum(["done", "skipped", "pending"]) }).strict(),
  summarize: (args: { status: string }) => `Mark an activity as ${args.status}`,
  async execute(ctx, args: { task_id: string; status: "done" | "skipped" | "pending" }) {
    const { data: task, error } = await ctx.admin.from("agent_plan_tasks").select("status,title").eq("user_id", ctx.userId).eq("id", args.task_id).abortSignal(timeout()).maybeSingle();
    if (error || !task) return { ok: false, message: "That activity was not found." };
    const { data, error: updateError } = await ctx.admin.rpc("vf_agent_set_task_status", { p_user_id: ctx.userId, p_task_id: args.task_id, p_status: args.status }).abortSignal(timeout());
    if (updateError || !data?.ok) return { ok: false, message: "Only activities in your current plan can be updated." };
    return { ok: true, message: `Marked "${task.title}" as ${args.status}.`, undo: { task_id: args.task_id, status: task.status } };
  },
  async undo(ctx, undo) {
    const parsed = z.object({ task_id: uuid, status: z.enum(["done", "skipped", "pending"]) }).safeParse(undo);
    if (!parsed.success) return { ok: false, message: "This change cannot be undone." };
    const { data, error } = await ctx.admin.rpc("vf_agent_set_task_status", { p_user_id: ctx.userId, p_task_id: parsed.data.task_id, p_status: parsed.data.status }).abortSignal(timeout());
    return !error && data?.ok ? { ok: true, message: "Restored the activity status." } : { ok: false, message: "The activity has changed since then." };
  },
});

const minutes = z.number().int().min(0).max(480);
const setAvailability = define({
  name: "set_availability", kind: "write", major: false,
  schema: z.object({
    minutes_by_weekday: z.tuple([minutes, minutes, minutes, minutes, minutes, minutes, minutes]).optional(),
    max_session_minutes: z.number().int().min(10).max(180).optional(),
  }).strict().refine(value => value.minutes_by_weekday || value.max_session_minutes, "Nothing to change"),
  summarize: () => "Update your study availability",
  async execute(ctx, args: { minutes_by_weekday?: number[]; max_session_minutes?: number }) {
    const previous = { minutes_by_weekday: ctx.profile.minutes_by_weekday, max_session_minutes: ctx.profile.max_session_minutes };
    const update = { ...(args.minutes_by_weekday ? { minutes_by_weekday: args.minutes_by_weekday } : {}), ...(args.max_session_minutes ? { max_session_minutes: args.max_session_minutes } : {}) };
    const { error } = await ctx.admin.from("agent_profiles").update(update).eq("user_id", ctx.userId).abortSignal(timeout());
    if (error) return { ok: false, message: "Could not update your availability." };
    await requestReplan(ctx, "availability");
    const weekly = (args.minutes_by_weekday ?? ctx.profile.minutes_by_weekday).reduce((sum, value) => sum + value, 0);
    return { ok: true, message: `Availability updated (${weekly} minutes a week). Your plan will adjust shortly.`, undo: previous };
  },
  async undo(ctx, undo) {
    const parsed = z.object({ minutes_by_weekday: z.array(minutes).length(7), max_session_minutes: z.number().int().min(10).max(180) }).safeParse(undo);
    if (!parsed.success) return { ok: false, message: "This change cannot be undone." };
    const { error } = await ctx.admin.from("agent_profiles").update(parsed.data).eq("user_id", ctx.userId).abortSignal(timeout());
    if (!error) await requestReplan(ctx, "availability-undo");
    return error ? { ok: false, message: "Could not restore your availability." } : { ok: true, message: "Restored your previous availability." };
  },
});

const addUnavailableDates = define({
  name: "add_unavailable_dates", kind: "write", major: false,
  schema: z.object({ start_date: isoDate, end_date: isoDate, note: z.string().trim().max(80).optional() }).strict()
    .refine(value => value.end_date >= value.start_date, "End date must be after start date"),
  summarize: (args: { start_date: string; end_date: string }) => `Block study time ${args.start_date} to ${args.end_date}`,
  async execute(ctx, args: { start_date: string; end_date: string; note?: string }) {
    const today = localDate(ctx.profile.timezone, ctx.now);
    if (args.end_date < today || args.start_date > addDays(today, 90) || args.end_date > addDays(args.start_date, 30)) {
      return { ok: false, message: "Choose up to 30 days within the next three months." };
    }
    const { count } = await ctx.admin.from("agent_memory").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId).abortSignal(timeout());
    if ((count ?? 0) >= AGENT_LIMITS.maxMemoryItems) return { ok: false, message: "You have too many saved constraints. Remove some in the control centre first." };
    const key = `away:${args.start_date}`;
    const { data, error } = await ctx.admin.from("agent_memory").upsert({
      user_id: ctx.userId, kind: "constraint", key, value: { note: args.note ?? null }, starts_on: args.start_date, ends_on: args.end_date, source: ctx.initiatedBy === "agent" ? "agent" : "user",
    }, { onConflict: "user_id,kind,key" }).select("id").abortSignal(timeout()).single();
    if (error || !data) return { ok: false, message: "Could not save those dates." };
    await requestReplan(ctx, "constraint");
    return { ok: true, message: `No study planned ${args.start_date === args.end_date ? `on ${args.start_date}` : `from ${args.start_date} to ${args.end_date}`}. Your plan will adjust shortly.`, undo: { memory_id: data.id } };
  },
  async undo(ctx, undo) {
    const id = uuid.safeParse(undo.memory_id);
    if (!id.success) return { ok: false, message: "This change cannot be undone." };
    const { error } = await ctx.admin.from("agent_memory").delete().eq("user_id", ctx.userId).eq("id", id.data).abortSignal(timeout());
    if (!error) await requestReplan(ctx, "constraint-undo");
    return error ? { ok: false, message: "Could not remove those dates." } : { ok: true, message: "Removed the blocked dates." };
  },
});

const goalFields = {
  title: z.string().trim().min(1).max(120),
  target_date: isoDate.nullable().optional(),
  target_score: z.number().int().min(0).max(100).nullable().optional(),
};

const createGoal = define({
  name: "create_goal", kind: "write", major: true,
  schema: z.object({ ...goalFields, kind: z.enum(["career", "skill", "assessment", "habit"]), skill_id: uuid.nullable().optional() }).strict(),
  summarize: (args: { title: string }) => `Add goal: ${args.title}`,
  async execute(ctx, args: { title: string; kind: string; target_date?: string | null; target_score?: number | null; skill_id?: string | null }) {
    const { count, error: countError } = await ctx.admin.from("agent_goals").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId).eq("status", "active").abortSignal(timeout());
    if (countError) return { ok: false, message: "Could not check your goals." };
    if ((count ?? 0) >= AGENT_LIMITS.maxActiveGoals) return { ok: false, message: `You can have up to ${AGENT_LIMITS.maxActiveGoals} active goals.` };
    if (args.target_date && args.target_date < localDate(ctx.profile.timezone, ctx.now)) return { ok: false, message: "The target date must be in the future." };
    if (args.skill_id) {
      const { data: skill } = await ctx.admin.from("skills").select("id").eq("id", args.skill_id).abortSignal(timeout()).maybeSingle();
      if (!skill) return { ok: false, message: "That skill was not found." };
    }
    const { data, error } = await ctx.admin.from("agent_goals").insert({
      user_id: ctx.userId, title: args.title, kind: args.kind, skill_id: args.skill_id ?? null, target_date: args.target_date ?? null,
      target_score: args.target_score ?? null, created_by: ctx.initiatedBy === "agent" ? "agent" : "user",
    }).select("id").abortSignal(timeout()).single();
    if (error || !data) return { ok: false, message: "Could not save the goal." };
    await requestReplan(ctx, "goal");
    return { ok: true, message: `Goal added: ${args.title}.`, data: { goal_id: data.id }, undo: { goal_id: data.id, created: true } };
  },
  async undo(ctx, undo) {
    const id = uuid.safeParse(undo.goal_id);
    if (!id.success) return { ok: false, message: "This change cannot be undone." };
    const { error } = await ctx.admin.from("agent_goals").update({ status: "archived" }).eq("user_id", ctx.userId).eq("id", id.data).abortSignal(timeout());
    return error ? { ok: false, message: "Could not remove the goal." } : { ok: true, message: "Goal archived." };
  },
});

const updateGoal = define({
  name: "update_goal", kind: "write", major: true,
  schema: z.object({
    goal_id: uuid, title: goalFields.title.optional(), target_date: goalFields.target_date, target_score: goalFields.target_score,
    status: z.enum(["active", "paused", "completed", "archived"]).optional(),
  }).strict(),
  summarize: (args: { status?: string; title?: string }) => args.status ? `Mark a goal as ${args.status}` : `Update goal${args.title ? `: ${args.title}` : ""}`,
  async execute(ctx, args: { goal_id: string; title?: string; target_date?: string | null; target_score?: number | null; status?: string }) {
    const { data: goal, error } = await ctx.admin.from("agent_goals").select("title,target_date,target_score,status").eq("user_id", ctx.userId).eq("id", args.goal_id).abortSignal(timeout()).maybeSingle();
    if (error || !goal) return { ok: false, message: "That goal was not found." };
    const update = Object.fromEntries(Object.entries({ title: args.title, target_date: args.target_date, target_score: args.target_score, status: args.status }).filter(([, value]) => value !== undefined));
    if (!Object.keys(update).length) return { ok: false, message: "Nothing to change." };
    const { error: updateError } = await ctx.admin.from("agent_goals").update(update).eq("user_id", ctx.userId).eq("id", args.goal_id).abortSignal(timeout());
    if (updateError) return { ok: false, message: "Could not update the goal." };
    await requestReplan(ctx, "goal");
    return { ok: true, message: `Goal updated: ${args.title ?? goal.title}.`, undo: { goal_id: args.goal_id, previous: goal } };
  },
  async undo(ctx, undo) {
    const parsed = z.object({ goal_id: uuid, previous: z.object({ title: z.string(), target_date: z.string().nullable(), target_score: z.number().nullable(), status: z.string() }) }).safeParse(undo);
    if (!parsed.success) return { ok: false, message: "This change cannot be undone." };
    const { error } = await ctx.admin.from("agent_goals").update(parsed.data.previous).eq("user_id", ctx.userId).eq("id", parsed.data.goal_id).abortSignal(timeout());
    return error ? { ok: false, message: "Could not restore the goal." } : { ok: true, message: "Goal restored." };
  },
});

const pauseAgent = define({
  name: "pause_agent", kind: "write", major: false,
  schema: z.object({ days: z.number().int().min(1).max(30).optional() }).strict(),
  summarize: (args: { days?: number }) => args.days ? `Pause Sage for ${args.days} days` : "Pause Sage",
  async execute(ctx, args: { days?: number }) {
    const pausedUntil = args.days ? new Date((ctx.now ?? new Date()).getTime() + args.days * 86400000).toISOString() : null;
    const previous = { status: ctx.profile.status, paused_until: ctx.profile.paused_until };
    const { error } = await ctx.admin.from("agent_profiles").update({ status: "paused", paused_until: pausedUntil }).eq("user_id", ctx.userId).neq("status", "disabled").abortSignal(timeout());
    if (error) return { ok: false, message: "Could not pause Sage." };
    return { ok: true, message: args.days ? `Sage is paused for ${args.days} days. Your plan stays available.` : "Sage is paused. Resume any time from the control centre.", undo: previous };
  },
  async undo(ctx, undo) {
    const parsed = z.object({ status: z.enum(["active", "paused"]), paused_until: z.string().nullable() }).safeParse(undo);
    if (!parsed.success) return { ok: false, message: "This change cannot be undone." };
    const { error } = await ctx.admin.from("agent_profiles").update(parsed.data).eq("user_id", ctx.userId).neq("status", "disabled").abortSignal(timeout());
    return error ? { ok: false, message: "Could not resume Sage." } : { ok: true, message: "Sage settings restored." };
  },
});

export const TOOL_REGISTRY: ReadonlyMap<string, ToolDefinition<unknown>> = new Map(
  [getTodayPlan, explainPlan, generatePlanTool, restorePlanTool, rescheduleTask, setTaskStatus, setAvailability, addUnavailableDates, createGoal, updateGoal, pauseAgent]
    .map(tool => [tool.name, tool]),
);

async function requestReplan(ctx: ToolContext, reason: string) {
  const minute = Math.floor((ctx.now ?? new Date()).getTime() / 60000);
  await ctx.admin.rpc("vf_agent_enqueue", { p_user_id: ctx.userId, p_kind: "replan", p_dedupe_key: `replan:${ctx.userId}:${minute}`, p_payload: { reason }, p_delay_seconds: 0 }).abortSignal(timeout());
}

export type ToolPolicy = { allowed: true; approval: boolean } | { allowed: false; reason: string };

/** Application-side permission decision. Model output can only propose; this decides. */
export function toolPolicy(tool: { kind: "read" | "write"; major: boolean; name: string }, ctx: Pick<ToolContext, "profile" | "channel" | "initiatedBy" | "requireApproval">): ToolPolicy {
  const { profile } = ctx;
  if (profile.status === "disabled") return { allowed: false, reason: "Sage is turned off. Turn it on in the control centre." };
  if (tool.kind === "read") return { allowed: true, approval: false };
  if (ctx.initiatedBy !== "user" && profile.status !== "active") return { allowed: false, reason: "Sage is paused." };
  if (ctx.requireApproval) return { allowed: true, approval: true };
  if (ctx.initiatedBy !== "user" && tool.name === "generate_plan" && !profile.allow_auto_reschedule) return { allowed: true, approval: true };
  if (ctx.channel === "control_centre" && ctx.initiatedBy === "user") return { allowed: true, approval: false };
  if (tool.major) return { allowed: true, approval: true };
  if (ctx.initiatedBy !== "user" && profile.autonomy === "suggest") return { allowed: true, approval: true };
  return { allowed: true, approval: false };
}

export type ToolExecution =
  | { status: "executed"; actionId: string | null; tool: string; message: string; data?: Record<string, unknown>; undoable: boolean }
  | { status: "pending_approval"; actionId: string; tool: string; message: string }
  | { status: "rejected" | "failed"; actionId: string | null; tool: string; message: string };

const ACTION_COLUMNS = "id,status,tool,result,summary";

export async function executeTool(ctx: ToolContext, name: string, rawArgs: unknown, idempotencyKey: string): Promise<ToolExecution> {
  const tool = TOOL_REGISTRY.get(name);
  if (!tool) return { status: "rejected", actionId: null, tool: name.slice(0, 48), message: "That action isn't available." };
  const parsed = tool.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) return { status: "rejected", actionId: null, tool: name, message: "That request had invalid details." };
  const policy = toolPolicy(tool, ctx);
  if (!policy.allowed) return { status: "rejected", actionId: null, tool: name, message: policy.reason };

  if (tool.kind === "read") {
    try {
      const outcome = await tool.execute(ctx, parsed.data, null);
      return outcome.ok
        ? { status: "executed", actionId: null, tool: name, message: outcome.message, data: outcome.data, undoable: false }
        : { status: "failed", actionId: null, tool: name, message: outcome.message };
    } catch {
      return { status: "failed", actionId: null, tool: name, message: "Could not load your learning plan right now." };
    }
  }
  if (!/^[A-Za-z0-9:_.-]{8,160}$/.test(idempotencyKey)) return { status: "rejected", actionId: null, tool: name, message: "Invalid request key." };

  const args = parsed.data as Record<string, unknown>;
  const targetId = args.task_id ?? args.goal_id;
  const subject = typeof targetId === "string" ? ctx.proposalTitles?.get(targetId) : undefined;
  const summary = [tool.summarize(parsed.data), subject].filter(Boolean).join(" — ").slice(0, 300);
  const now = ctx.now ?? new Date();
  const insert = await ctx.admin.from("agent_actions").upsert({
    user_id: ctx.userId, tool: name, args, summary,
    status: policy.approval ? "pending_approval" : "approved", initiated_by: ctx.initiatedBy, channel: ctx.channel,
    requires_approval: policy.approval, idempotency_key: idempotencyKey,
    expires_at: policy.approval ? new Date(now.getTime() + AGENT_LIMITS.approvalTtlHours * 3600000).toISOString() : null,
  }, { onConflict: "user_id,idempotency_key", ignoreDuplicates: true }).select(ACTION_COLUMNS).abortSignal(timeout());
  if (insert.error) return { status: "failed", actionId: null, tool: name, message: "Could not record that action." };

  const created = insert.data?.[0];
  if (!created) {
    // Replay of an earlier request: report the recorded outcome, never execute twice.
    const { data: prior } = await ctx.admin.from("agent_actions").select(ACTION_COLUMNS).eq("user_id", ctx.userId).eq("idempotency_key", idempotencyKey).abortSignal(timeout()).maybeSingle();
    return describeAction(prior, name);
  }
  if (policy.approval) {
    await notify(ctx.admin, ctx.profile, { kind: "approval_needed", title: "Sage needs your approval", body: summary, dedupeKey: `approval:${created.id}` });
    return { status: "pending_approval", actionId: created.id, tool: name, message: `Waiting for your approval: ${summary}.` };
  }
  return runApprovedAction(ctx, tool, created.id, parsed.data);
}

function describeAction(action: { id: string; status: string; tool: string; result: { message?: string } | null; summary: string } | null, name: string): ToolExecution {
  if (!action) return { status: "failed", actionId: null, tool: name, message: "Could not find that action." };
  if (action.status === "pending_approval") return { status: "pending_approval", actionId: action.id, tool: action.tool, message: `Waiting for your approval: ${action.summary}.` };
  if (action.status === "executed" || action.status === "undone") return { status: "executed", actionId: action.id, tool: action.tool, message: action.result?.message ?? action.summary, undoable: false };
  return { status: "failed", actionId: action.id, tool: action.tool, message: action.result?.message ?? "That action did not complete." };
}

async function runApprovedAction(ctx: ToolContext, tool: ToolDefinition<unknown>, actionId: string, args: unknown): Promise<ToolExecution> {
  let outcome: ToolOutcome;
  try { outcome = await tool.execute(ctx, args, actionId); }
  catch { outcome = { ok: false, message: "That action could not be completed." }; }
  await ctx.admin.from("agent_actions").update({
    status: outcome.ok ? "executed" : "failed", result: { message: outcome.message.slice(0, 500) },
    undo: outcome.ok && tool.undo && outcome.undo ? outcome.undo : null, executed_at: new Date().toISOString(),
  }).eq("user_id", ctx.userId).eq("id", actionId).eq("status", "approved").abortSignal(timeout());
  return outcome.ok
    ? { status: "executed", actionId, tool: tool.name, message: outcome.message, data: outcome.data, undoable: Boolean(tool.undo && outcome.undo) }
    : { status: "failed", actionId, tool: tool.name, message: outcome.message };
}

/** Approval re-validates arguments and permissions against current state before executing. */
export async function decideAction(ctx: ToolContext, actionId: string, decision: "approve" | "reject"): Promise<ToolExecution> {
  const { data: action, error } = await ctx.admin.from("agent_actions").select("id,tool,args,status,expires_at")
    .eq("user_id", ctx.userId).eq("id", actionId).abortSignal(timeout()).maybeSingle();
  if (error || !action) return { status: "failed", actionId: null, tool: "unknown", message: "That request was not found." };
  const tool = TOOL_REGISTRY.get(action.tool);
  const nowIso = (ctx.now ?? new Date()).toISOString();
  const claim = await ctx.admin.from("agent_actions")
    .update({ status: decision === "approve" ? "approved" : "rejected", decided_at: nowIso })
    .eq("user_id", ctx.userId).eq("id", actionId).eq("status", "pending_approval").gt("expires_at", nowIso)
    .select("id").abortSignal(timeout());
  if (claim.error || !claim.data?.length) return { status: "failed", actionId, tool: action.tool, message: "This request was already handled or has expired." };
  if (decision === "reject") return { status: "rejected", actionId, tool: action.tool, message: "Request declined." };

  const parsed = tool?.schema.safeParse(action.args);
  const policy = tool ? toolPolicy(tool, { ...ctx, initiatedBy: "user", channel: "control_centre", requireApproval: false }) : null;
  if (!tool || !parsed?.success || !policy?.allowed) {
    await ctx.admin.from("agent_actions").update({ status: "failed", result: { message: "No longer allowed." } }).eq("user_id", ctx.userId).eq("id", actionId).abortSignal(timeout());
    return { status: "failed", actionId, tool: action.tool, message: "This action is no longer allowed." };
  }
  return runApprovedAction(ctx, tool, actionId, parsed.data);
}

export async function undoAction(ctx: ToolContext, actionId: string): Promise<ToolExecution> {
  const since = new Date((ctx.now ?? new Date()).getTime() - 7 * 86400000).toISOString();
  const claim = await ctx.admin.from("agent_actions").update({ status: "undoing" })
    .eq("user_id", ctx.userId).eq("id", actionId).eq("status", "executed").not("undo", "is", null).gt("executed_at", since)
    .select("id,tool,undo").abortSignal(timeout());
  const action = claim.data?.[0];
  if (claim.error || !action) return { status: "failed", actionId, tool: "unknown", message: "This change can no longer be undone." };
  const tool = TOOL_REGISTRY.get(action.tool);
  let outcome: ToolOutcome;
  try { outcome = tool?.undo ? await tool.undo(ctx, action.undo as Record<string, unknown>) : { ok: false, message: "This change cannot be undone." }; }
  catch { outcome = { ok: false, message: "Could not undo that change." }; }
  await ctx.admin.from("agent_actions").update(outcome.ok ? { status: "undone", undone_at: new Date().toISOString(), undo: null } : { status: "executed" })
    .eq("user_id", ctx.userId).eq("id", actionId).eq("status", "undoing").abortSignal(timeout());
  return outcome.ok ? { status: "executed", actionId, tool: action.tool, message: outcome.message, undoable: false } : { status: "failed", actionId, tool: action.tool, message: outcome.message };
}
