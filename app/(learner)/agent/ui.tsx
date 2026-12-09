"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { ArrowRight, Bot, CalendarDays, CalendarRange, Check, ChevronDown, CircleAlert, Clock3, Inbox, Loader2, Pause, Play, Power, RotateCcw, Settings2, Target, Undo2 } from "lucide-react";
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
  { value: "assist", label: "Assist", text: "Sage handles routine rescheduling. You approve plan changes after new results." },
  { value: "autonomous", label: "Autonomous", text: "Routine plan changes are automatic." },
];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const field = "block text-xs font-semibold text-ink";
const selectCls = "min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-forest focus:ring-2 focus:ring-forest/15";
const small = "!min-h-10 !px-3 !py-1.5 text-xs";

const VIEWS = [
  { id: "today", label: "Today", icon: CalendarDays },
  { id: "plan", label: "Plan", icon: CalendarRange },
  { id: "inbox", label: "Inbox", icon: Inbox },
  { id: "settings", label: "Settings", icon: Settings2 },
] as const;
type View = (typeof VIEWS)[number]["id"];

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const fmtDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const tone = (status: string) => (status === "done" || status === "executed" ? "good" : status === "failed" || status === "rejected" || status === "missed" ? "bad" : status === "pending_approval" ? "warn" : "neutral") as "good" | "bad" | "warn" | "neutral";
const label = (s: string) => s.replace(/_/g, " ");
const statusIcon = (status: string) => (status === "done" || status === "executed" ? <Check size={12} aria-hidden="true" /> : status === "failed" || status === "rejected" || status === "missed" ? <CircleAlert size={12} aria-hidden="true" /> : <Clock3 size={12} aria-hidden="true" />);

function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="panel min-w-0 p-4 sm:p-6">
      <h2 id={id} className="section-title">{title}</h2>
      {description && <p className="mt-1 text-sm leading-6 text-muted">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}
const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-muted">{children}</p>;
const disclosure = "flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-ink hover:bg-paper-soft [&::-webkit-details-marker]:hidden";

function DetailsCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="panel group">
      <summary className={`${disclosure} px-4 py-3 text-base sm:px-6`}>
        {title}<ChevronDown size={18} className="text-muted group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="border-t border-line p-4 sm:p-6">{children}</div>
    </details>
  );
}

export function AgentControlCentre() {
  const [state, setState] = useState<AgentState | null>(null);
  const [load, setLoad] = useState<LoadState>("loading");
  const [errorText, setErrorText] = useState("");
  const [busyKeys, setBusyKeys] = useState<Set<string>>(new Set());
  const busyRef = useRef<Set<string>>(new Set());
  const refreshId = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++refreshId.current;
    try {
      const res = await fetch("/api/agent/state", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (id !== refreshId.current) return;
      if (res.ok) { setState(data as AgentState); setLoad("ready"); return; }
      if (data?.code === "agent_unavailable" || res.status === 404) setLoad("unavailable");
      else if (res.status === 503) setLoad("paused");
      else { setErrorText(data?.error || "Could not load Sage."); setLoad("error"); }
    } catch {
      if (id !== refreshId.current) return;
      setErrorText("Network error. Please try again.");
      setLoad("error");
    }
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

  const profile = state?.profile;
  const status = load === "ready" ? profile?.status : undefined;
  const wrap = (body: React.ReactNode) => (
    <div className="mx-auto max-w-6xl">
      <header className="page-header !items-center">
        <span className="icon-tile bg-sage-soft text-forest"><Bot size={22} aria-hidden="true" /></span>
        <div className="flex-1 basis-52">
          <p className="eyebrow">Study planner</p>
          <h1 className="page-title">Sage agent</h1>
          <p className="page-description">Plans your week from your goals and availability. Sage proposes; you approve anything that changes your plan.</p>
        </div>
        {status && <Badge tone={status === "active" ? "good" : status === "paused" ? "warn" : "neutral"}>{status === "active" ? "Active" : status === "paused" ? "Paused" : "Off"}</Badge>}
      </header>
      {body}
    </div>
  );

  if (load === "loading") return wrap(<p className="flex items-center gap-2 text-sm text-muted" role="status"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />Loading Sage…</p>);
  if (load === "unavailable") return wrap(<div className="panel p-6"><h2 className="font-semibold">Sage isn’t available yet</h2><p className="mt-2 text-sm text-muted">The Sage agent hasn’t been switched on for your account. Your roadmap and practice tools keep working as usual.</p></div>);
  if (load === "paused") return wrap(<div className="panel p-6"><h2 className="font-semibold">Sage is temporarily paused</h2><p className="mt-2 text-sm text-muted">Sage is paused for maintenance. Your plan is safe and will resume automatically.</p><Button variant="soft" className="mt-4" onClick={() => { setLoad("loading"); void refresh(); }}>Check again</Button></div>);
  if (load === "error" || !state) return wrap(<div className="panel p-6" role="alert"><h2 className="font-semibold">Couldn’t load Sage</h2><p className="mt-2 text-sm text-muted">{errorText}</p><Button variant="soft" className="mt-4" onClick={() => { setLoad("loading"); void refresh(); }}>Try again</Button></div>);

  if (!profile || profile.status === "disabled") {
    return wrap(
      <section className="panel-quiet p-6 sm:p-10" aria-labelledby="sage-start">
        <h2 id="sage-start" className="font-display font-bold text-3xl sm:text-4xl">{profile ? "Sage is off" : "Make a study plan that fits your week"}</h2>
        <p className="mt-3 max-w-xl text-sm leading-6 text-muted">Sage turns your roadmap, goals and availability into daily activities. You choose whether it can reschedule missed work and send reminders.</p>
        <Button className="mt-6" loading={api.busy("enable")} onClick={() => api.control("enable", { op: "enable", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, "Sage is on.")}><Power className="h-4 w-4" aria-hidden="true" />Turn on Sage</Button>
      </section>,
    );
  }

  return wrap(<AgentWorkspace state={state} profile={profile} api={api} />);
}

function AgentWorkspace({ state, profile, api }: { state: AgentState; profile: Profile; api: Api }) {
  const [view, setView] = useState<View>("today");
  const tabs = useRef<HTMLDivElement>(null);
  const approvalCount = state.approvals.length;
  const unreadCount = state.notifications.filter(notice => !notice.read_at).length;

  useEffect(() => {
    const openLinkedView = () => {
      const hash = window.location.hash;
      const linked = VIEWS.find(item => `#${item.id}` === hash);
      if (linked) setView(linked.id);
      else if (!hash) setView("today");
    };
    openLinkedView();
    window.addEventListener("hashchange", openLinkedView);
    return () => window.removeEventListener("hashchange", openLinkedView);
  }, []);

  function openView(next: View, focusTab = false) {
    setView(next);
    const url = new URL(window.location.href);
    url.hash = next === "today" ? "" : next;
    window.history.replaceState(null, "", url);
    if (focusTab) tabs.current?.querySelector<HTMLButtonElement>(`#sage-tab-${next}`)?.focus();
  }

  function handleTabKeys(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const length = VIEWS.length;
    const key = event.key;
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
    event.preventDefault();
    const next = key === "Home" ? 0 : key === "End" ? length - 1 : (index + (key === "ArrowRight" ? 1 : -1) + length) % length;
    openView(VIEWS[next].id, true);
  }

  return (
    <>
      <div ref={tabs} role="tablist" aria-label="Sage workspace" className="mb-5 grid grid-cols-4 gap-0.5 rounded-xl border border-line bg-paper-soft p-1 sm:mb-6 sm:w-fit sm:gap-1">
        {VIEWS.map(({ id, label: name, icon: Icon }, index) => (
          <button
            key={id}
            type="button"
            id={`sage-tab-${id}`}
            role="tab"
            aria-controls={`sage-panel-${id}`}
            aria-describedby={id === "inbox" && approvalCount + unreadCount > 0 ? "sage-inbox-count" : undefined}
            aria-selected={view === id}
            tabIndex={view === id ? 0 : -1}
            onClick={() => openView(id)}
            onKeyDown={event => handleTabKeys(event, index)}
            className="relative flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2 text-xs font-semibold text-muted hover:text-ink aria-selected:bg-surface aria-selected:text-forest aria-selected:shadow-soft sm:min-w-28 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm"
          >
            <Icon size={17} aria-hidden="true" />{name}
            {id === "inbox" && approvalCount + unreadCount > 0 && <span className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-forest sm:static" aria-hidden="true" />}
          </button>
        ))}
      </div>
      {approvalCount + unreadCount > 0 && <span id="sage-inbox-count" hidden>{approvalCount + unreadCount} awaiting attention</span>}

      <div id="sage-panel-today" role="tabpanel" aria-labelledby="sage-tab-today" tabIndex={0} hidden={view !== "today"}>
        <div className="space-y-4 sm:space-y-5">
          {approvalCount > 0 && (
            <aside className="callout flex-wrap items-center justify-between gap-x-4 gap-y-2" data-tone="warning">
              <p className="flex items-center gap-2 font-semibold"><CircleAlert size={17} aria-hidden="true" />{approvalCount === 1 ? "One change needs your approval" : `${approvalCount} changes need your approval`}</p>
              <Button variant="soft" className={small} onClick={() => openView("inbox", true)}>Review in inbox <ArrowRight size={15} aria-hidden="true" /></Button>
            </aside>
          )}
          {profile.status === "paused" && (
            <aside className="callout flex-wrap items-center justify-between gap-x-4 gap-y-2" data-tone="info">
              <p className="flex items-center gap-2"><Pause size={17} aria-hidden="true" />{profile.paused_until ? `Sage is paused until ${fmtTime(profile.paused_until)}.` : "Sage is paused until you resume it."}</p>
              <Button variant="soft" className={small} loading={api.busy("resume")} onClick={() => api.control("resume", { op: "resume" }, "Sage resumed.")}>Resume Sage</Button>
            </aside>
          )}
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(15rem,0.44fr)] lg:gap-5">
            <TodayCard state={state} api={api} showPlan={() => openView("plan", true)} />
            <aside aria-label="Planning shortcuts" className="panel overflow-hidden">
              <button type="button" className="flex w-full items-center gap-3 p-4 text-left hover:bg-paper-soft sm:p-5" onClick={() => openView("plan", true)}>
                <span className="icon-tile text-forest"><Target size={19} aria-hidden="true" /></span>
                <span className="min-w-0 flex-1"><span className="block text-sm font-bold">Study plan &amp; goals</span><span className="mt-0.5 block text-xs leading-5 text-muted">{state.plan ? "See what’s scheduled next" : "Build a plan around your goals"}</span></span>
                <ArrowRight size={16} className="text-muted" aria-hidden="true" />
              </button>
              <button type="button" className="flex w-full items-center gap-3 border-t border-line p-4 text-left hover:bg-paper-soft sm:p-5" onClick={() => openView("settings", true)}>
                <span className="icon-tile text-forest"><Clock3 size={19} aria-hidden="true" /></span>
                <span className="min-w-0 flex-1"><span className="block text-sm font-bold">Study availability</span><span className="mt-0.5 block text-xs leading-5 text-muted">Set hours or block days off</span></span>
                <ArrowRight size={16} className="text-muted" aria-hidden="true" />
              </button>
            </aside>
          </div>
        </div>
      </div>

      <div id="sage-panel-plan" role="tabpanel" aria-labelledby="sage-tab-plan" tabIndex={0} hidden={view !== "plan"} className="space-y-5">
        <PlanCard state={state} api={api} />
        <GoalsCard state={state} api={api} />
        <HistoryCard state={state} api={api} />
      </div>

      <div id="sage-panel-inbox" role="tabpanel" aria-labelledby="sage-tab-inbox" tabIndex={0} hidden={view !== "inbox"} className="space-y-5">
        {approvalCount > 0 && <Approvals items={state.approvals} api={api} />}
        <NotificationsCard items={state.notifications} api={api} />
        <ActivityCard actions={state.actions} api={api} />
      </div>

      <div id="sage-panel-settings" role="tabpanel" aria-labelledby="sage-tab-settings" tabIndex={0} hidden={view !== "settings"} className="space-y-5">
        <AvailabilityCard key={JSON.stringify([profile.minutes_by_weekday, profile.max_session_minutes, profile.horizon_days, profile.timezone])} state={state} profile={profile} api={api} />
        <PermissionsCard profile={profile} api={api} />
        <StatusCard profile={profile} api={api} />
        <UsageCard usage={state.usage} />
      </div>
    </>
  );
}

function StatusCard({ profile, api }: { profile: Profile; api: Api }) {
  const [days, setDays] = useState("");
  const paused = profile.status === "paused";
  return (
    <Section id="agent-status" title="Manage Sage" description="Pause planning and reminders for a break, or turn off Sage.">
      <div className="flex flex-wrap items-end gap-3">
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
        <Button variant="ghost" className="text-rust" loading={api.busy("disable")} onClick={() => api.control("disable", { op: "disable" }, "Sage is off.")}><Power className="h-4 w-4" aria-hidden="true" />Turn off Sage</Button>
      </div>
    </Section>
  );
}

function Approvals({ items, api }: { items: Action[]; api: Api }) {
  const hasPlanProposal = items.some(action => action.tool === "generate_plan");
  return (
    <section aria-labelledby="agent-approvals" aria-describedby={hasPlanProposal ? "agent-plan-approval-note" : undefined} className="panel border-amber-200 p-5 md:p-6">
      <h2 id="agent-approvals" className="section-title flex items-center gap-2"><CircleAlert size={18} className="text-amber-800" aria-hidden="true" />Needs your approval ({items.length})</h2>
      <p className="mt-1 text-sm text-muted">Sage will not apply these until you approve. Declining leaves your plan unchanged.</p>
      {hasPlanProposal && <p id="agent-plan-approval-note" className="mt-2 text-sm text-muted">Automatic plan updates are on hold until you review the proposed plan.</p>}
      <ul className="divided mt-4">
        {items.map(a => (
          <li key={a.id} className="py-4 first:pt-0 last:pb-0">
            <p className="text-sm font-semibold text-ink">{a.summary}</p>
            <p className="mt-1 text-[13px] text-muted">Awaiting approval · proposed {fmtTime(a.created_at)}{a.expires_at ? ` · expires ${fmtTime(a.expires_at)}` : ""}</p>
            <div className="mt-3 flex gap-2">
              <Button className={small} loading={api.busy(`review:${a.id}`)} onClick={() => api.actionOp(`review:${a.id}`, "approve", a.id)}><Check className="h-3.5 w-3.5" aria-hidden="true" />Approve<span className="sr-only"> {a.summary}</span></Button>
              <Button variant="soft" className={small} disabled={api.busy(`review:${a.id}`)} onClick={() => api.actionOp(`review:${a.id}`, "reject", a.id)}>Decline<span className="sr-only"> {a.summary}</span></Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function TaskRow({ task, state, api }: { task: Task; state: AgentState; api: Api }) {
  const [date, setDate] = useState(task.scheduled_date);
  const busyKey = `task:${task.id}`;
  const busy = api.busy(busyKey);
  const set = (status: string) => api.tool(busyKey, "update_task_status", { task_id: task.id, status });
  const pending = task.status === "pending";
  return (
    <li aria-busy={busy || undefined} className="min-w-0 py-3.5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-[1_1_12rem]">
          <h3 className={`break-words text-[15px] font-semibold ${task.status === "done" ? "text-muted line-through" : "text-ink"}`}>{task.title}</h3>
          <p className="mt-1 text-[13px] leading-5 text-muted">{KIND_LABEL[task.kind]} · {task.minutes} min{task.skill_name ? ` · ${task.skill_name}` : ""}</p>
        </div>
        {pending ? (
          <div className="flex flex-wrap gap-2">
            <Link href={kindHref(task.kind)} className="primary-link !min-h-10 !px-2.5 !py-1.5 text-xs">{task.kind === "learn" || task.kind === "review" ? "Open roadmap" : "Open practice"}<span className="sr-only"> for {task.title}</span><ArrowRight size={14} aria-hidden="true" /></Link>
            <Button variant="soft" className={small} disabled={busy} onClick={() => set("done")}><Check size={15} aria-hidden="true" />Mark done<span className="sr-only"> {task.title}</span></Button>
          </div>
        ) : <Badge tone={tone(task.status)}>{label(task.status)}</Badge>}
      </div>
      <details className="group mt-1.5">
        <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-lg text-xs font-semibold text-muted hover:text-ink [&::-webkit-details-marker]:hidden">
          {pending ? "Task options" : "Task details"}<span className="sr-only"> for {task.title}</span><ChevronDown size={15} className="group-open:rotate-180" aria-hidden="true" />
        </summary>
        {task.reason && <p className="mb-2 text-xs leading-5 text-muted">{task.reason}</p>}
        {pending ? (
          <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void api.tool(busyKey, "reschedule_task", { task_id: task.id, date }); }}>
            <div>
              <label htmlFor={`move-${task.id}`} className={field}>Move to another day</label>
              <input id={`move-${task.id}`} type="date" required value={date} min={state.today} max={addDays(state.today, 13)} onChange={e => setDate(e.target.value)} className="mt-1 min-h-10 rounded-xl border border-line bg-surface px-2 text-xs text-ink focus:border-forest focus:outline-none focus:ring-2 focus:ring-forest/15" />
            </div>
            <Button type="submit" variant="soft" className={small} disabled={busy || !date || date === task.scheduled_date}>Move task</Button>
            <Button type="button" variant="ghost" className={small} disabled={busy} onClick={() => set("skipped")}>Skip task</Button>
          </form>
        ) : (
          <Button variant="soft" className={small} disabled={busy} onClick={() => set("pending")}><Undo2 size={14} aria-hidden="true" />Mark as pending</Button>
        )}
      </details>
    </li>
  );
}

function TodayCard({ state, api, showPlan }: { state: AgentState; api: Api; showPlan: () => void }) {
  const tasks = state.tasks.filter(t => t.scheduled_date === state.today && t.status !== "cancelled");
  const pending = tasks.filter(task => task.status === "pending");
  const minutes = pending.reduce((total, task) => total + task.minutes, 0);
  return (
    <section aria-labelledby="agent-today" className="min-w-0 panel min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line bg-paper-soft p-4 sm:p-6">
        <div>
          <p className="mb-1.5 text-[13px] font-semibold text-moss"><time dateTime={state.today}>{fmtDate(state.today)}</time></p>
          <h2 id="agent-today" className="font-display font-bold text-3xl">Today’s activities</h2>
          <p className="mt-1.5 text-sm text-muted" aria-live="polite">{pending.length ? `${pending.length} ${pending.length === 1 ? "activity" : "activities"} left · ${minutes} min` : tasks.length ? "No activities left for today" : "Nothing scheduled for today"}</p>
        </div>
        <CalendarDays size={23} className="mt-1 text-forest" aria-hidden="true" />
      </div>
      {tasks.length > 0 ? (
        <ul className="divided p-4 sm:p-6">{[...pending, ...tasks.filter(task => task.status !== "pending")].map(t => <TaskRow key={t.id} task={t} state={state} api={api} />)}</ul>
      ) : (
        <div className="p-4 sm:p-6">
          <Empty>{state.plan ? "See your plan for upcoming activities." : "Build a study plan to get your first activities."}</Empty>
          {state.plan
            ? <Button variant="soft" className="mt-4" onClick={showPlan}>View study plan <ArrowRight size={16} aria-hidden="true" /></Button>
            : <Button className="mt-4" loading={api.busy("generate")} onClick={() => api.tool("generate", "generate_plan", {})}>Build a plan</Button>}
        </div>
      )}
    </section>
  );
}

function PlanCard({ state, api }: { state: AgentState; api: Api }) {
  const { plan } = state;
  const shown = state.tasks.filter(t => ["pending", "done", "skipped", "missed"].includes(t.status));
  const groups = new Map<string, Task[]>();
  for (const t of shown) groups.set(t.scheduled_date, [...(groups.get(t.scheduled_date) ?? []), t]);
  const dates = [...groups.entries()].sort(([left], [right]) => left.localeCompare(right));
  return (
    <section className="panel p-4 sm:p-6" aria-labelledby="agent-plan">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="agent-plan" className="section-title">Study plan</h2>
          <p className="mt-1 text-sm leading-6 text-muted">
            {plan ? `${fmtDate(plan.start_date)} to ${fmtDate(addDays(plan.start_date, plan.horizon_days - 1))}${plan.summary?.totalMinutes !== undefined ? ` · ${plan.summary.totalMinutes} min planned` : ""}` : "Build a plan using your study goals and availability."}
          </p>
        </div>
        <Button variant={plan ? "soft" : "primary"} loading={api.busy("generate")} onClick={() => api.tool("generate", "generate_plan", {})}><RotateCcw size={16} aria-hidden="true" />{plan ? "Rebuild plan" : "Build a plan"}</Button>
      </div>
      {dates.length > 0 && (
        <div className="mt-5 space-y-2">
          {dates.map(([date, tasks], index) => (
            <details key={date} className="group rounded-xl border border-line" open={index === 0}>
              <summary className={disclosure}>
                <span><time dateTime={date}>{fmtDate(date)}</time>{date === state.today && <span className="ml-2 text-xs text-forest">Today</span>}</span>
                <span className="flex shrink-0 items-center gap-2 text-xs text-muted">{tasks.length} {tasks.length === 1 ? "activity" : "activities"}<ChevronDown size={16} className="group-open:rotate-180" aria-hidden="true" /></span>
              </summary>
              <ul className="divide-y divide-line border-t border-line px-3">
                {tasks.map(task => (
                  <li key={task.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm">
                    <div className="min-w-0"><span className="break-words font-semibold text-ink">{task.title}</span><p className="mt-1 text-xs text-muted">{KIND_LABEL[task.kind]} · {task.minutes} min</p></div>
                    <Badge tone={tone(task.status)}>{label(task.status)}</Badge>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      )}
      {plan && dates.length === 0 && <p className="mt-4 text-sm text-muted">No activities in this plan.</p>}
      {plan && (
        <details className="group mt-4 rounded-xl border border-line">
          <summary className={disclosure}>Plan details <ChevronDown size={16} className="group-open:rotate-180" aria-hidden="true" /></summary>
          <div className="space-y-2 border-t border-line px-3 py-3 text-xs leading-5 text-muted">
            <p>Version {plan.version}{plan.summary?.capacityMinutes !== undefined ? ` · ${plan.summary.capacityMinutes} min available` : ""}</p>
            {plan.reason && <p>{plan.reason}</p>}
            {plan.summary?.notes && plan.summary.notes.length > 0 && <ul className="list-disc pl-5">{plan.summary.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
          </div>
        </details>
      )}
    </section>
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
    <Section id="agent-goals" title="Study goals" description="Give Sage a skill, career, assessment or habit to plan around.">
      {state.goals.length === 0 ? <Empty>No goals yet. Add one and Sage will plan around it.</Empty> : (
        <ul className="divided">
          {state.goals.map(g => (
            <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div>
                <p className="text-sm font-semibold text-ink">{g.title}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted"><Badge>{g.kind}</Badge><Badge tone={g.status === "active" ? "good" : "warn"}>{g.status}</Badge>{g.target_date ? `Target ${fmtDate(g.target_date)}` : "No target date"}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {g.status === "active" ? <Button variant="soft" className={small} loading={api.busy(`goal:${g.id}:paused`)} onClick={() => upd(g, "paused")}>Pause<span className="sr-only"> {g.title}</span></Button> : <Button variant="soft" className={small} loading={api.busy(`goal:${g.id}:active`)} onClick={() => upd(g, "active")}>Resume<span className="sr-only"> {g.title}</span></Button>}
                <Button variant="soft" className={small} loading={api.busy(`goal:${g.id}:completed`)} onClick={() => upd(g, "completed")}>Complete<span className="sr-only"> {g.title}</span></Button>
                <Button variant="ghost" className={small} loading={api.busy(`goal:${g.id}:archived`)} onClick={() => upd(g, "archived")}>Archive<span className="sr-only"> {g.title}</span></Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-2 sm:items-end xl:grid-cols-[minmax(0,1fr)_9rem_10rem_auto]">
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
    <Section id="agent-availability" title="Study availability" description="Set the time Sage can use when planning your week.">
      <form onSubmit={save}>
        <fieldset>
          <legend className="text-xs font-semibold text-ink">Minutes available each day</legend>
          <div className="mt-2 grid grid-cols-4 gap-2.5 sm:grid-cols-7 sm:gap-3">
            {DAYS.map((d, i) => (
              <div key={d}><label htmlFor={`min-${d}`} className="block text-xs font-semibold text-muted">{d}</label><Input id={`min-${d}`} type="number" inputMode="numeric" min={0} max={480} step={5} className="mt-1 !px-2" value={mins[i]} onChange={e => setMins(m => m.map((v, j) => (j === i ? e.target.value : v)))} /></div>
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
        <form onSubmit={addRange} className="mt-3 grid gap-3 sm:grid-cols-2 sm:items-end xl:grid-cols-[10rem_10rem_minmax(0,1fr)_auto]">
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
    { key: "allow_notifications", label: "Send reminders and updates", text: "Reminders appear in your Sage inbox." },
    { key: "allow_llm_tools", label: "Allow model-assisted planning in chat", text: "Sage can propose plan changes when you ask. You review and approve the proposed change." },
    { key: "allow_weekly_summary", label: "Weekly summary", text: "A short recap of your week." },
  ];
  return (
    <Section id="agent-permissions" title="What Sage can do" description="Sage makes changes to your study plan, goals and availability based on these permissions.">
      <fieldset>
        <legend className="text-xs font-semibold text-ink">How much can Sage do on its own?</legend>
        <div className="mt-2 grid gap-2 md:grid-cols-3">
          {AUTONOMY.map(a => (
            <label key={a.value} className={`flex cursor-pointer gap-3 rounded-xl border p-3 text-sm focus-within:ring-2 focus-within:ring-forest/30 ${profile.autonomy === a.value ? "border-forest bg-sage-soft" : "border-line"}`}>
              <input type="radio" name="autonomy" value={a.value} checked={profile.autonomy === a.value} disabled={api.busy("autonomy")} onChange={() => api.control("autonomy", { op: "settings", autonomy: a.value }, "Autonomy updated.")} className="mt-1 accent-forest" />
              <span><span className="block font-semibold text-ink">{a.label}</span><span className="mt-0.5 block text-xs leading-5 text-muted">{a.text}</span></span>
            </label>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted">Goal changes always need your approval.</p>
        <p className="mt-2 text-xs text-muted">Model-assisted chat also requires separate <Link href="/account#external-ai" className="text-moss underline">external AI permission</Link>. Read the <Link href="/privacy#sage" className="text-forest underline">Sage privacy details</Link>.</p>
      </fieldset>
      <div className="mt-5 space-y-3">
        {toggles.map(t => (
          <label key={t.key} className="flex cursor-pointer items-start gap-3 text-sm">
            <input type="checkbox" role="switch" className="mt-1 h-4 w-4 accent-forest" checked={Boolean(profile[t.key])} disabled={api.busy(`perm:${t.key}`)} onChange={e => api.control(`perm:${t.key}`, { op: "settings", [t.key]: e.target.checked }, "Permission updated.")} />
            <span><span className="block font-semibold text-ink">{t.label}</span><span className="block text-xs text-muted">{t.text}</span></span>
          </label>
        ))}
      </div>
    </Section>
  );
}

function ActivityCard({ actions, api }: { actions: Action[]; api: Api }) {
  return (
    <DetailsCard title="Recent activity & undo">
      {actions.length === 0 ? <Empty>Nothing yet. Changes Sage makes will show up here.</Empty> : (
        <ol className="divided">
          {actions.map(a => (
            <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">{a.summary}</p>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted"><Badge tone={tone(a.status)}>{statusIcon(a.status)}{label(a.status)}</Badge>{a.initiated_by === "user" ? "You" : label(a.initiated_by)} · {fmtTime(a.executed_at || a.created_at)}</p>
                {a.result?.message && <p className="mt-1 text-xs text-muted">{a.result.message}</p>}
              </div>
              {a.undoable && <Button variant="soft" className={small} loading={api.busy(`undo:${a.id}`)} onClick={() => api.actionOp(`undo:${a.id}`, "undo", a.id)}><Undo2 className="h-3.5 w-3.5" aria-hidden="true" />Undo<span className="sr-only">: {a.summary}</span></Button>}
            </li>
          ))}
        </ol>
      )}
    </DetailsCard>
  );
}

function HistoryCard({ state, api }: { state: AgentState; api: Api }) {
  return (
    <DetailsCard title="Plan history">
      {state.history.length === 0 ? <Empty>No earlier plans.</Empty> : (
        <ul className="divided">
          {state.history.map(h => (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
              <div>
                <p className="font-semibold text-ink">Version {h.version} <Badge className="ml-1" tone={h.status === "active" ? "good" : "neutral"}>{label(h.status)}</Badge></p>
                <p className="mt-0.5 text-xs text-muted">{h.reason ? `${h.reason} · ` : ""}by {h.created_by === "user" ? "you" : label(h.created_by)} · {fmtTime(h.created_at)}</p>
              </div>
              {h.status === "superseded" && <Button variant="soft" className={small} loading={api.busy(`restore:${h.id}`)} onClick={() => api.tool(`restore:${h.id}`, "restore_plan", { plan_id: h.id })}>Restore<span className="sr-only"> version {h.version}</span></Button>}
            </li>
          ))}
        </ul>
      )}
    </DetailsCard>
  );
}

function NotificationsCard({ items, api }: { items: Notice[]; api: Api }) {
  const unread = items.filter(n => !n.read_at);
  return (
    <Section id="agent-notifications" title="Notifications">
      {items.length === 0 ? <Empty>No notifications.</Empty> : (
        <>
          {unread.length > 0 && <Button variant="soft" className={`${small} mb-3`} loading={api.busy("read-all")} onClick={() => api.notify({ op: "read_all" }, "read-all")}>Mark all read ({unread.length})</Button>}
          <ul className="space-y-2">
            {items.map(n => (
              <li key={n.id} className={`rounded-xl border p-3 ${n.read_at ? "border-line text-muted" : "border-forest/30 bg-sage-soft"}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className={`text-sm ${n.read_at ? "" : "font-semibold text-ink"}`}>{!n.read_at && <span className="sr-only">Unread: </span>}{n.title}</p>
                    {n.body && <p className="mt-0.5 text-xs text-muted">{n.body}</p>}
                    <p className="mt-1 text-xs text-muted">{fmtTime(n.created_at)}{n.link && n.link.startsWith("/") && !n.link.startsWith("//") ? <> · <Link href={n.link} className="font-semibold text-forest underline underline-offset-2">Open</Link></> : null}</p>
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
        <div className={`h-full rounded-full ${pct >= 90 ? "bg-amber-600" : "bg-forest"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function UsageCard({ usage }: { usage: AgentState["usage"] }) {
  return (
    <DetailsCard title="Today’s AI usage">
      <div className="grid gap-4 sm:grid-cols-2">
        <Meter id="usage-calls" text="AI calls" value={usage.calls} max={usage.callLimit} />
        <Meter id="usage-tokens" text="Tokens" value={usage.tokens} max={usage.tokenLimit} />
      </div>
      <p className="mt-3 text-xs text-muted">Estimated cost today: ${(usage.costMicros / 1e6).toFixed(4)}. Planning and reminders don’t use AI quota.</p>
    </DetailsCard>
  );
}
