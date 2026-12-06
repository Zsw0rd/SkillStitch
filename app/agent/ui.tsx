"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell, Bot, CalendarDays, Check, Loader2, Pause, Play, Power, RotateCcw, ShieldCheck, Sparkles, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/toast/bus";

type Autonomy = "suggest" | "assist" | "autonomous";
type Profile = {
  status: "active" | "paused" | "disabled"; paused_until: string | null; autonomy: Autonomy;
  allow_auto_reschedule: boolean; allow_notifications: boolean; allow_llm_tools: boolean; allow_weekly_summary: boolean;
  timezone: string; minutes_by_weekday: number[]; max_session_minutes: number; horizon_days: number; last_planned_on: string | null;
};
type Task = { id: string; kind: "assess" | "learn" | "practice" | "review"; skill_name: string | null; title: string; scheduled_date: string; minutes: number; reason: string | null; status: string; reschedule_count: number };
type Plan = { id: string; version: number; start_date: string; horizon_days: number; reason: string | null; created_by: string; created_at: string; summary: { totalMinutes?: number; capacityMinutes?: number; notes?: string[] } | null };
type Action = { id: string; tool: string; summary: string; status: string; initiated_by: string; channel: string; requires_approval: boolean; result: { message?: string } | null; created_at: string; executed_at: string | null; expires_at: string | null; undoable: boolean };
type Goal = { id: string; title: string; kind: string; target_date: string | null; status: string; created_by: string };
type Constraint = { id: string; key: string; value: { note?: string } | null; starts_on: string; ends_on: string };
type Notice = { id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string };
type AgentState = {
  enabled: boolean; llmEnabled: boolean; profile: Profile | null; today: string; plan: Plan | null; tasks: Task[];
  history: { id: string; version: number; status: string; reason: string | null; created_by: string; created_at: string }[];
  goals: Goal[]; constraints: Constraint[]; actions: Action[]; approvals: Action[]; notifications: Notice[];
  usage: { calls: number; tokens: number; costMicros: number; callLimit: number; tokenLimit: number };
};
type LoadState = "loading" | "ready" | "unavailable" | "paused" | "error";
type Api = {
  busy: (key: string) => boolean;
  control: (key: string, body: Record<string, unknown>, ok?: string) => Promise<boolean>;
  tool: (key: string, tool: string, args: Record<string, unknown>) => Promise<boolean>;
  actionOp: (key: string, op: "approve" | "reject" | "undo", actionId: string) => Promise<boolean>;
  notify: (body: Record<string, unknown>, key: string) => Promise<boolean>;
};

const KIND_LABEL: Record<Task["kind"], string> = { assess: "Assessment", learn: "Learn", practice: "Practice", review: "Review" };
const kindHref = (kind: Task["kind"]) => (kind === "learn" || kind === "review" ? "/roadmap" : "/practice-test");
const AUTONOMY: { value: Autonomy; label: string; text: string }[] = [
  { value: "suggest", label: "Suggest only", text: "Sage proposes every change for approval." },
  { value: "assist", label: "Assist", text: "Routine rescheduling is automatic; plan changes after new results need approval." },
  { value: "autonomous", label: "Autonomous", text: "Routine plan changes are automatic." },
];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const field = "block text-xs font-semibold text-ink";
const selectCls = "min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-forest focus:ring-2 focus:ring-forest/15";
const small = "!min-h-9 !px-3 !py-1.5 text-xs";

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const fmtDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const tone = (status: string) => (status === "done" || status === "executed" ? "good" : status === "failed" || status === "rejected" || status === "missed" ? "bad" : status === "pending_approval" ? "warn" : "neutral") as "good" | "bad" | "warn" | "neutral";
const label = (s: string) => s.replace(/_/g, " ");

function Section({ id, title, icon, children, className = "" }: { id: string; title: string; icon?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section aria-labelledby={id} className={`panel p-5 md:p-6 ${className}`}>
      <h2 id={id} className="flex items-center gap-2 text-base font-semibold text-ink">{icon}{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}
const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-muted">{children}</p>;

export function AgentControlCentre() {
  const [state, setState] = useState<AgentState | null>(null);
  const [load, setLoad] = useState<LoadState>("loading");
  const [errorText, setErrorText] = useState("");
  const [busyKeys, setBusyKeys] = useState<Set<string>>(new Set());
  const busyRef = useRef<Set<string>>(new Set());

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/agent/state", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (res.ok) { setState(data as AgentState); setLoad("ready"); return; }
      if (data?.code === "agent_unavailable" || res.status === 404) setLoad("unavailable");
      else if (res.status === 503) setLoad("paused");
      else { setErrorText(data?.error || "Could not load Sage."); setLoad("error"); }
    } catch { setErrorText("Network error. Please try again."); setLoad("error"); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const run = useCallback(async (key: string, url: string, body: Record<string, unknown>, okText?: string) => {
    if (busyRef.current.has(key)) return false;
    busyRef.current.add(key); setBusyKeys(new Set(busyRef.current));
    let ok = false;
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      ok = res.ok;
      const message: string = data?.message || data?.error || (ok ? okText || "Done." : "Something went wrong.");
      const text = ok && data?.status === "pending_approval" && !/approv/i.test(message) ? `${message} It is waiting for your approval.` : message;
      toast(ok ? "Sage" : "Sage couldn't do that", text);
      if (ok) await refresh();
    } catch { toast("Sage", "Network error. Please try again."); }
    finally { busyRef.current.delete(key); setBusyKeys(new Set(busyRef.current)); }
    return ok;
  }, [refresh]);

  const api: Api = {
    busy: key => busyKeys.has(key),
    control: (key, body, ok) => run(key, "/api/agent/control", body, ok),
    tool: (key, tool, args) => run(key, "/api/agent/actions", { op: "tool", tool, args, idempotency_key: crypto.randomUUID() }),
    actionOp: (key, op, id) => run(key, "/api/agent/actions", { op, action_id: id }),
    notify: (body, key) => run(key, "/api/agent/notifications", body),
  };

  const header = (
    <header className="mb-6">
      <p className="eyebrow mb-3">Your planning companion</p>
      <h1 className="page-title flex items-center gap-2"><Bot className="h-7 w-7 text-sky" aria-hidden="true" />Sage agent</h1>
      <p className="page-description">Sage plans your study days, reschedules around your life and reminds you. It never changes your scores, XP, assessment results or course completion.</p>
    </header>
  );
  const wrap = (body: React.ReactNode) => <div className="mx-auto max-w-5xl">{header}{body}</div>;

  if (load === "loading") return wrap(<p className="flex items-center gap-2 text-sm text-muted" role="status"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />Loading Sage…</p>);
  if (load === "unavailable") return wrap(<div className="panel p-6"><h2 className="font-semibold">Sage isn’t available yet</h2><p className="mt-2 text-sm text-muted">The Sage agent hasn’t been switched on for your account. Your roadmap and practice tools keep working as usual.</p></div>);
  if (load === "paused") return wrap(<div className="panel p-6"><h2 className="font-semibold">Sage is temporarily paused</h2><p className="mt-2 text-sm text-muted">Sage is paused for maintenance. Your plan is safe and will resume automatically.</p><Button variant="soft" className="mt-4" onClick={() => { setLoad("loading"); void refresh(); }}>Check again</Button></div>);
  if (load === "error" || !state) return wrap(<div className="panel p-6" role="alert"><h2 className="font-semibold">Couldn’t load Sage</h2><p className="mt-2 text-sm text-muted">{errorText}</p><Button variant="soft" className="mt-4" onClick={() => { setLoad("loading"); void refresh(); }}>Try again</Button></div>);

  const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { profile } = state;

  if (!profile || profile.status === "disabled") {
    return wrap(
      <div className="panel p-6 md:p-8">
        <span className="icon-tile"><Sparkles size={18} aria-hidden="true" /></span>
        <h2 className="mt-4 text-lg font-semibold">{profile ? "Sage is off" : "Meet Sage, your planning companion"}</h2>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm leading-6 text-muted">
          <li>Builds a daily study plan from your roadmap, goals and available time.</li>
          <li>Reschedules missed work and sends gentle reminders.</li>
          <li>You choose how much it can do on its own, and you can undo changes.</li>
          <li>Never touches your scores, XP, assessment results or course completion.</li>
        </ul>
        <Button className="mt-5" loading={api.busy("enable")} onClick={() => api.control("enable", { op: "enable", timezone: tz() }, "Sage is on.")}><Power className="h-4 w-4" aria-hidden="true" />Turn on Sage</Button>
      </div>,
    );
  }

  return wrap(
    <div className="space-y-5">
      <StatusCard profile={profile} api={api} />
      {state.approvals.length > 0 && <Approvals items={state.approvals} api={api} />}
      <TodayCard state={state} api={api} />
      <PlanCard state={state} api={api} />
      <GoalsCard state={state} api={api} />
      <AvailabilityCard key={JSON.stringify([profile.minutes_by_weekday, profile.max_session_minutes, profile.horizon_days, profile.timezone])} state={state} profile={profile} api={api} />
      <PermissionsCard profile={profile} api={api} />
      <ActivityCard actions={state.actions} api={api} />
      <HistoryCard state={state} api={api} />
      <NotificationsCard items={state.notifications} api={api} />
      <UsageCard usage={state.usage} />
    </div>,
  );
}

function StatusCard({ profile, api }: { profile: Profile; api: Api }) {
  const [days, setDays] = useState("");
  const paused = profile.status === "paused";
  const level = AUTONOMY.find(a => a.value === profile.autonomy)?.label ?? profile.autonomy;
  return (
    <Section id="agent-status" title="Status" icon={<ShieldCheck size={17} aria-hidden="true" />}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={paused ? "warn" : "good"}>{paused ? (profile.paused_until ? `Paused until ${fmtTime(profile.paused_until)}` : "Paused") : "Active"}</Badge>
        <Badge>Autonomy: {level}</Badge>
        <Badge>{profile.timezone}</Badge>
      </div>
      <p className="mt-3 text-sm leading-6 text-muted">While active, Sage rebuilds your plan when things change, moves missed tasks forward and sends reminders. Changes are limited to your plan, goals and availability.</p>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        {paused ? (
          <Button loading={api.busy("resume")} onClick={() => api.control("resume", { op: "resume" }, "Sage resumed.")}><Play className="h-4 w-4" aria-hidden="true" />Resume</Button>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor="pause-days" className={field}>Pause for</label>
              <select id="pause-days" className={`${selectCls} mt-1`} value={days} onChange={e => setDays(e.target.value)}>
                <option value="">Until I resume</option><option value="1">1 day</option><option value="3">3 days</option><option value="7">7 days</option>
              </select>
            </div>
            <Button variant="soft" loading={api.busy("pause")} onClick={() => api.control("pause", days ? { op: "pause", days: Number(days) } : { op: "pause" }, "Sage paused.")}><Pause className="h-4 w-4" aria-hidden="true" />Pause</Button>
          </div>
        )}
        <Button variant="ghost" className="text-rust" loading={api.busy("disable")} onClick={() => api.control("disable", { op: "disable" }, "Sage is off.")}><Power className="h-4 w-4" aria-hidden="true" />Turn off</Button>
      </div>
    </Section>
  );
}

function Approvals({ items, api }: { items: Action[]; api: Api }) {
  const hasPlanProposal = items.some(action => action.tool === "generate_plan");
  return (
    <section aria-labelledby="agent-approvals" aria-describedby={hasPlanProposal ? "agent-plan-approval-note" : undefined} className="rounded-2xl border border-amber-300 bg-amber-50 p-5 md:p-6">
      <h2 id="agent-approvals" className="text-base font-semibold text-amber-900">Needs your approval ({items.length})</h2>
      {hasPlanProposal && (
        <p id="agent-plan-approval-note" className="mt-2 text-sm text-amber-900">
          This plan proposal puts automatic plan updates, including rescheduling missed activities, on hold while it awaits your decision.
        </p>
      )}
      <ul className="mt-4 space-y-3">
        {items.map(a => (
          <li key={a.id} className="rounded-xl border border-amber-200 bg-surface p-4">
            <p className="text-sm font-semibold text-ink">{a.summary}</p>
            <p className="mt-1 text-xs text-muted">Proposed {fmtTime(a.created_at)}{a.expires_at ? ` · expires ${fmtTime(a.expires_at)}` : ""}</p>
            <div className="mt-3 flex gap-2">
              <Button className={small} loading={api.busy(`approve:${a.id}`)} onClick={() => api.actionOp(`approve:${a.id}`, "approve", a.id)}><Check className="h-3.5 w-3.5" aria-hidden="true" />Approve<span className="sr-only">: {a.summary}</span></Button>
              <Button variant="soft" className={small} loading={api.busy(`reject:${a.id}`)} onClick={() => api.actionOp(`reject:${a.id}`, "reject", a.id)}>Decline<span className="sr-only">: {a.summary}</span></Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function TaskRow({ task, state, api }: { task: Task; state: AgentState; api: Api }) {
  const [date, setDate] = useState(task.scheduled_date);
  const set = (status: string) => api.tool(`task:${task.id}:${status}`, "update_task_status", { task_id: task.id, status });
  const pending = task.status === "pending";
  return (
    <li className="rounded-xl border border-line bg-paper p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className={`text-sm font-semibold ${task.status === "done" ? "text-muted line-through" : "text-ink"}`}>{task.title}</p>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted"><Badge>{KIND_LABEL[task.kind]}</Badge>{task.minutes} min{task.skill_name ? ` · ${task.skill_name}` : ""}</p>
        </div>
        <Badge tone={tone(task.status)}>{label(task.status)}</Badge>
      </div>
      {task.reason && <p className="mt-2 text-[11px] leading-5 text-muted">{task.reason}</p>}
      <div className="mt-3 flex flex-wrap items-end gap-2">
        {pending ? (
          <>
            <Link href={kindHref(task.kind)} className="secondary-link !min-h-9 !px-3 !py-1.5 text-xs">Open</Link>
            <Button className={small} loading={api.busy(`task:${task.id}:done`)} onClick={() => set("done")}>Mark done</Button>
            <Button variant="soft" className={small} loading={api.busy(`task:${task.id}:skipped`)} onClick={() => set("skipped")}>Skip</Button>
          </>
        ) : (
          <Button variant="soft" className={small} loading={api.busy(`task:${task.id}:pending`)} onClick={() => set("pending")}><Undo2 className="h-3.5 w-3.5" aria-hidden="true" />Back to pending</Button>
        )}
        {pending && (
          <div className="flex items-end gap-2">
            <div>
              <label htmlFor={`move-${task.id}`} className="block text-[11px] font-semibold text-muted">Move to…</label>
              <input id={`move-${task.id}`} type="date" value={date} min={state.today} max={addDays(state.today, 13)} onChange={e => setDate(e.target.value)} className="min-h-9 rounded-xl border border-line bg-surface px-2 text-xs text-ink focus:border-forest focus:outline-none focus:ring-2 focus:ring-forest/15" />
            </div>
            <Button variant="soft" className={small} disabled={!date || date === task.scheduled_date} loading={api.busy(`move:${task.id}`)} onClick={() => api.tool(`move:${task.id}`, "reschedule_task", { task_id: task.id, date })}>Move</Button>
          </div>
        )}
      </div>
    </li>
  );
}

function TodayCard({ state, api }: { state: AgentState; api: Api }) {
  const tasks = state.tasks.filter(t => t.scheduled_date === state.today && t.status !== "cancelled");
  return (
    <Section id="agent-today" title="Today’s activities" icon={<CalendarDays size={17} aria-hidden="true" />}>
      {tasks.length === 0 ? <Empty>Nothing scheduled for today. Enjoy the breathing room, or rebuild your plan below.</Empty> : <ul className="space-y-3">{tasks.map(t => <TaskRow key={t.id} task={t} state={state} api={api} />)}</ul>}
    </Section>
  );
}

function PlanCard({ state, api }: { state: AgentState; api: Api }) {
  const { plan } = state;
  const shown = state.tasks.filter(t => ["pending", "done", "skipped", "missed"].includes(t.status));
  const groups = new Map<string, Task[]>();
  for (const t of shown) groups.set(t.scheduled_date, [...(groups.get(t.scheduled_date) ?? []), t]);
  const dates = [...groups.keys()].sort();
  return (
    <Section id="agent-plan" title="This plan">
      {plan ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <Badge>Version {plan.version}</Badge>
          <span>{plan.summary?.totalMinutes ?? 0} of {plan.summary?.capacityMinutes ?? 0} min planned</span>
          <span>· {fmtDate(plan.start_date)} for {plan.horizon_days} days</span>
        </div>
      ) : <Empty>No plan yet. Sage will build one shortly, or you can build one now.</Empty>}
      {plan?.reason && <p className="mt-2 text-sm text-muted">{plan.reason}</p>}
      {plan?.summary?.notes && plan.summary.notes.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">{plan.summary.notes.map(n => <li key={n}>{n}</li>)}</ul>}
      {dates.length > 0 && (
        <div className="mt-4 space-y-4">
          {dates.map(d => (
            <div key={d}>
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted">{fmtDate(d)}{d === state.today ? " · Today" : ""}</h3>
              <ul className="mt-2 space-y-1.5">
                {groups.get(d)!.map(t => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                    <span className="text-ink">{t.title} <span className="text-xs text-muted">· {KIND_LABEL[t.kind]} · {t.minutes} min</span></span>
                    <Badge tone={tone(t.status)}>{label(t.status)}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      <Button variant="soft" className="mt-4" loading={api.busy("generate")} onClick={() => api.tool("generate", "generate_plan", {})}><RotateCcw className="h-4 w-4" aria-hidden="true" />Rebuild plan</Button>
    </Section>
  );
}

function GoalsCard({ state, api }: { state: AgentState; api: Api }) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("skill");
  const [target, setTarget] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const ok = await api.tool("goal:create", "create_goal", { title: title.trim(), kind, target_date: target || null });
    if (ok) { setTitle(""); setTarget(""); }
  };
  const upd = (g: Goal, status: string) => api.tool(`goal:${g.id}:${status}`, "update_goal", { goal_id: g.id, status });
  return (
    <Section id="agent-goals" title="Goals">
      {state.goals.length === 0 ? <Empty>No goals yet. Add one and Sage will plan around it.</Empty> : (
        <ul className="space-y-2">
          {state.goals.map(g => (
            <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-paper p-3">
              <div>
                <p className="text-sm font-semibold text-ink">{g.title}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted"><Badge>{g.kind}</Badge><Badge tone={g.status === "active" ? "good" : "warn"}>{g.status}</Badge>{g.target_date ? `Target ${fmtDate(g.target_date)}` : "No target date"}</p>
              </div>
              <div className="flex gap-2">
                {g.status === "active" ? <Button variant="soft" className={small} loading={api.busy(`goal:${g.id}:paused`)} onClick={() => upd(g, "paused")}>Pause<span className="sr-only"> {g.title}</span></Button> : <Button variant="soft" className={small} loading={api.busy(`goal:${g.id}:active`)} onClick={() => upd(g, "active")}>Resume<span className="sr-only"> {g.title}</span></Button>}
                <Button variant="soft" className={small} loading={api.busy(`goal:${g.id}:completed`)} onClick={() => upd(g, "completed")}>Complete<span className="sr-only"> {g.title}</span></Button>
                <Button variant="ghost" className={small} loading={api.busy(`goal:${g.id}:archived`)} onClick={() => upd(g, "archived")}>Archive<span className="sr-only"> {g.title}</span></Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-[1fr_9rem_10rem_auto] sm:items-end">
        <div><label htmlFor="goal-title" className={field}>New goal</label><Input id="goal-title" className="mt-1 !min-h-11" value={title} maxLength={120} onChange={e => setTitle(e.target.value)} placeholder="e.g. Finish SQL practice" required /></div>
        <div><label htmlFor="goal-kind" className={field}>Type</label><select id="goal-kind" className={`${selectCls} mt-1`} value={kind} onChange={e => setKind(e.target.value)}><option value="skill">Skill</option><option value="career">Career</option><option value="assessment">Assessment</option><option value="habit">Habit</option></select></div>
        <div><label htmlFor="goal-date" className={field}>Target date (optional)</label><input id="goal-date" type="date" className={`${selectCls} mt-1`} value={target} min={addDays(state.today, 1)} onChange={e => setTarget(e.target.value)} /></div>
        <Button type="submit" disabled={!title.trim()} loading={api.busy("goal:create")}>Add goal</Button>
      </form>
      <p className="mt-2 text-xs text-muted">Goal changes always need your approval when Sage proposes them.</p>
    </Section>
  );
}

function AvailabilityCard({ state, profile, api }: { state: AgentState; profile: Profile; api: Api }) {
  const [mins, setMins] = useState(profile.minutes_by_weekday.map(String));
  const [session, setSession] = useState(String(profile.max_session_minutes));
  const [horizon, setHorizon] = useState(String(profile.horizon_days));
  const [zone, setZone] = useState(profile.timezone);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const nums = mins.map(Number);
  const valid = nums.every(n => Number.isInteger(n) && n >= 0 && n <= 480) && Number(session) >= 10 && Number(session) <= 180 && Number(horizon) >= 1 && Number(horizon) <= 14 && zone.trim().length > 0;
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (valid) void api.control("settings", { op: "settings", minutes_by_weekday: nums, max_session_minutes: Number(session), horizon_days: Number(horizon), timezone: zone.trim() }, "Availability saved.");
  };
  const addRange = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await api.tool("unavail:add", "add_unavailable_dates", { start_date: from, end_date: to || from, ...(note.trim() ? { note: note.trim() } : {}) });
    if (ok) { setFrom(""); setTo(""); setNote(""); }
  };
  return (
    <Section id="agent-availability" title="Availability">
      <form onSubmit={save}>
        <fieldset>
          <legend className="text-xs font-semibold text-ink">Minutes available each day</legend>
          <div className="mt-2 grid grid-cols-4 gap-3 sm:grid-cols-7">
            {DAYS.map((d, i) => (
              <div key={d}><label htmlFor={`min-${d}`} className="block text-[11px] font-semibold text-muted">{d}</label><Input id={`min-${d}`} type="number" inputMode="numeric" min={0} max={480} step={5} className="mt-1 !px-2" value={mins[i]} onChange={e => setMins(m => m.map((v, j) => (j === i ? e.target.value : v)))} /></div>
            ))}
          </div>
        </fieldset>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div><label htmlFor="max-session" className={field}>Longest session (10–180 min)</label><Input id="max-session" type="number" min={10} max={180} step={5} className="mt-1" value={session} onChange={e => setSession(e.target.value)} /></div>
          <div><label htmlFor="horizon" className={field}>Plan horizon (1–14 days)</label><Input id="horizon" type="number" min={1} max={14} className="mt-1" value={horizon} onChange={e => setHorizon(e.target.value)} /></div>
          <div><label htmlFor="tz" className={field}>Timezone</label><Input id="tz" className="mt-1" value={zone} maxLength={64} onChange={e => setZone(e.target.value)} /></div>
        </div>
        <Button type="submit" className="mt-4" disabled={!valid} loading={api.busy("settings")}>Save availability</Button>
      </form>
      <div className="mt-6 border-t border-line pt-5">
        <h3 className="text-sm font-semibold text-ink">Unavailable dates</h3>
        {state.constraints.length === 0 ? <div className="mt-2"><Empty>No blocked dates.</Empty></div> : (
          <ul className="mt-2 space-y-2">
            {state.constraints.map(c => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                <span>{fmtDate(c.starts_on)}{c.ends_on !== c.starts_on ? ` – ${fmtDate(c.ends_on)}` : ""}{c.value?.note ? <span className="text-xs text-muted"> · {c.value.note}</span> : null}</span>
                <Button variant="ghost" className={small} loading={api.busy(`forget:${c.id}`)} onClick={() => api.control(`forget:${c.id}`, { op: "forget_constraint", memory_id: c.id }, "Date removed.")}>Remove<span className="sr-only"> {fmtDate(c.starts_on)}</span></Button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={addRange} className="mt-3 grid gap-3 sm:grid-cols-[10rem_10rem_1fr_auto] sm:items-end">
          <div><label htmlFor="un-from" className={field}>From</label><input id="un-from" type="date" required min={state.today} className={`${selectCls} mt-1`} value={from} onChange={e => { setFrom(e.target.value); if (to && to < e.target.value) setTo(""); }} /></div>
          <div><label htmlFor="un-to" className={field}>To (optional)</label><input id="un-to" type="date" min={from || state.today} className={`${selectCls} mt-1`} value={to} onChange={e => setTo(e.target.value)} /></div>
          <div><label htmlFor="un-note" className={field}>Note (optional)</label><Input id="un-note" className="mt-1" maxLength={80} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Travelling" /></div>
          <Button type="submit" variant="soft" disabled={!from} loading={api.busy("unavail:add")}>Add dates</Button>
        </form>
      </div>
    </Section>
  );
}

function PermissionsCard({ profile, api }: { profile: Profile; api: Api }) {
  const toggles: { key: keyof Profile; label: string; text: string }[] = [
    { key: "allow_auto_reschedule", label: "Reschedule missed tasks automatically", text: "Move tasks you couldn’t finish to the next suitable day." },
    { key: "allow_notifications", label: "Send reminders and updates", text: "Notifications appear in this page." },
    { key: "allow_llm_tools", label: "Let Sage chat make plan changes", text: "In mentor chat, Sage can reschedule or update your plan when you ask." },
    { key: "allow_weekly_summary", label: "Weekly summary", text: "A short recap of your week." },
  ];
  return (
    <Section id="agent-permissions" title="Permissions">
      <fieldset>
        <legend className="text-xs font-semibold text-ink">How much can Sage do on its own?</legend>
        <div className="mt-2 grid gap-2 md:grid-cols-3">
          {AUTONOMY.map(a => (
            <label key={a.value} className={`flex cursor-pointer gap-3 rounded-xl border p-3 text-sm focus-within:ring-2 focus-within:ring-forest/30 ${profile.autonomy === a.value ? "border-forest bg-forest/5" : "border-line"}`}>
              <input type="radio" name="autonomy" value={a.value} checked={profile.autonomy === a.value} disabled={api.busy("autonomy")} onChange={() => api.control("autonomy", { op: "settings", autonomy: a.value }, "Autonomy updated.")} className="mt-1 accent-[#32634b]" />
              <span><span className="block font-semibold text-ink">{a.label}</span><span className="mt-0.5 block text-xs leading-5 text-muted">{a.text}</span></span>
            </label>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted">Goal changes always need your approval.</p>
      </fieldset>
      <div className="mt-5 space-y-3">
        {toggles.map(t => (
          <label key={t.key} className="flex cursor-pointer items-start gap-3 text-sm">
            <input type="checkbox" role="switch" className="mt-1 h-4 w-4 accent-[#32634b]" checked={Boolean(profile[t.key])} disabled={api.busy(`perm:${t.key}`)} onChange={e => api.control(`perm:${t.key}`, { op: "settings", [t.key]: e.target.checked }, "Permission updated.")} />
            <span><span className="block font-semibold text-ink">{t.label}</span><span className="block text-xs text-muted">{t.text}</span></span>
          </label>
        ))}
      </div>
    </Section>
  );
}

function ActivityCard({ actions, api }: { actions: Action[]; api: Api }) {
  return (
    <Section id="agent-activity" title="Recent activity">
      {actions.length === 0 ? <Empty>Nothing yet. Changes Sage makes will show up here.</Empty> : (
        <ul className="space-y-2">
          {actions.map(a => (
            <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-line p-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">{a.summary}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted"><Badge tone={tone(a.status)}>{label(a.status)}</Badge>{a.initiated_by === "user" ? "You" : label(a.initiated_by)} · {fmtTime(a.executed_at || a.created_at)}</p>
                {a.result?.message && <p className="mt-1 text-xs text-muted">{a.result.message}</p>}
              </div>
              {a.undoable && <Button variant="soft" className={small} loading={api.busy(`undo:${a.id}`)} onClick={() => api.actionOp(`undo:${a.id}`, "undo", a.id)}><Undo2 className="h-3.5 w-3.5" aria-hidden="true" />Undo<span className="sr-only">: {a.summary}</span></Button>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function HistoryCard({ state, api }: { state: AgentState; api: Api }) {
  return (
    <Section id="agent-history" title="Plan history">
      {state.history.length === 0 ? <Empty>No earlier plans.</Empty> : (
        <ul className="space-y-2">
          {state.history.map(h => (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm">
              <div>
                <p className="font-semibold text-ink">Version {h.version} <Badge className="ml-1" tone={h.status === "active" ? "good" : "neutral"}>{label(h.status)}</Badge></p>
                <p className="mt-0.5 text-xs text-muted">{h.reason ? `${h.reason} · ` : ""}by {h.created_by === "user" ? "you" : label(h.created_by)} · {fmtTime(h.created_at)}</p>
              </div>
              {h.status === "superseded" && <Button variant="soft" className={small} loading={api.busy(`restore:${h.id}`)} onClick={() => api.tool(`restore:${h.id}`, "restore_plan", { plan_id: h.id })}>Restore<span className="sr-only"> version {h.version}</span></Button>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function NotificationsCard({ items, api }: { items: Notice[]; api: Api }) {
  const unread = items.filter(n => !n.read_at);
  return (
    <Section id="agent-notifications" title="Notifications" icon={<Bell size={17} aria-hidden="true" />}>
      {items.length === 0 ? <Empty>No notifications.</Empty> : (
        <>
          {unread.length > 0 && <Button variant="soft" className={`${small} mb-3`} loading={api.busy("read-all")} onClick={() => api.notify({ op: "read_all" }, "read-all")}>Mark all read ({unread.length})</Button>}
          <ul className="space-y-2">
            {items.map(n => (
              <li key={n.id} className={`rounded-xl border p-3 ${n.read_at ? "border-line text-muted" : "border-forest/30 bg-forest/5"}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className={`text-sm ${n.read_at ? "" : "font-semibold text-ink"}`}>{!n.read_at && <span className="sr-only">Unread: </span>}{n.title}</p>
                    {n.body && <p className="mt-0.5 text-xs text-muted">{n.body}</p>}
                    <p className="mt-1 text-[11px] text-muted">{fmtTime(n.created_at)}{n.link && n.link.startsWith("/") && !n.link.startsWith("//") ? <> · <Link href={n.link} className="font-semibold text-forest underline underline-offset-2">Open</Link></> : null}</p>
                  </div>
                  {!n.read_at && <Button variant="ghost" className={small} loading={api.busy(`read:${n.id}`)} onClick={() => api.notify({ op: "read", ids: [n.id] }, `read:${n.id}`)}>Mark read<span className="sr-only">: {n.title}</span></Button>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

function Meter({ id, text, value, max }: { id: string; text: string; value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div>
      <div className="flex justify-between text-xs"><span id={id} className="font-semibold text-ink">{text}</span><span className="text-muted">{value.toLocaleString()} / {max.toLocaleString()}</span></div>
      <div role="progressbar" aria-labelledby={id} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(value, max)} aria-valuetext={`${value} of ${max}`} className="mt-1.5 h-2 overflow-hidden rounded-full bg-paper-soft">
        <div className={`h-full rounded-full ${pct >= 90 ? "bg-rust" : "bg-forest"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function UsageCard({ usage }: { usage: AgentState["usage"] }) {
  return (
    <Section id="agent-usage" title="Today’s Sage AI usage">
      <div className="grid gap-4 sm:grid-cols-2">
        <Meter id="usage-calls" text="AI calls" value={usage.calls} max={usage.callLimit} />
        <Meter id="usage-tokens" text="Tokens" value={usage.tokens} max={usage.tokenLimit} />
      </div>
      <p className="mt-3 text-xs text-muted">Estimated cost today: ${(usage.costMicros / 1e6).toFixed(4)}. Planning and reminders don’t use AI quota.</p>
    </Section>
  );
}
