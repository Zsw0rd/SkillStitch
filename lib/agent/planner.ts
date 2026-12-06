import { rankLearningSkills } from "../learningPlan";
import type {
  ExistingTask, IsoDate, PlanOutput, PlannedTask, PlannerDependency, PlannerInput, PlannerResource,
  PlannerSkill, PlannerTaskKind, PlannerWeights,
} from "./plannerTypes";

/** Initial educational heuristics. They need validation with real learners before being treated as evidence-based. */
export const DEFAULT_PLANNER_WEIGHTS: PlannerWeights = {
  unknownGap: 100,
  prerequisiteBoost: 1.5,
  deadlineBoost: 1.25,
  deadlineUrgencyDays: 28,
  staleAssessmentDays: 21,
  reviewIntervalDays: 21,
  maxReschedules: 2,
  maxTasksPerDay: 3,
  focusSkills: 3,
  defaultTaskMinutes: 30,
  assessMinutes: 15,
  reviewMinutes: 15,
};

const DAY_MS = 86_400_000;
const MAX_LEARN_PER_SKILL = 6;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const round2 = (value: number) => Math.round(value * 100) / 100;
const num = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

function toMs(date: unknown): number | null {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [y, m, d] = date.split("-").map(Number);
  const ms = Date.UTC(y, m - 1, d);
  const back = new Date(ms);
  return back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d ? ms : null;
}

function mustMs(date: IsoDate): number {
  const ms = toMs(date);
  if (ms === null) throw new RangeError(`Invalid date: ${String(date)}`);
  return ms;
}

/** Pure UTC calendar arithmetic on YYYY-MM-DD strings. Throws RangeError for an invalid date. */
export function addDays(date: IsoDate, days: number): IsoDate {
  return new Date(mustMs(date) + Math.trunc(days) * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = Monday ... 6 = Sunday. Throws RangeError for an invalid date. */
export function weekdayIndex(date: IsoDate): number {
  return (new Date(mustMs(date)).getUTCDay() + 6) % 7;
}

export function validatePlannerInput(input: PlannerInput): string[] {
  const problems: string[] = [];
  const badDate = (label: string, value: unknown) => { if (toMs(value) === null) problems.push(`${label} must be a valid YYYY-MM-DD date`); };
  badDate("today", input.today);
  if (input.goalDeadline !== null) badDate("goalDeadline", input.goalDeadline);
  if (!Number.isInteger(input.horizonDays) || input.horizonDays < 1 || input.horizonDays > 14) problems.push("horizonDays must be a whole number from 1 to 14");
  const a = input.availability;
  if (!Array.isArray(a?.minutesByWeekday) || a.minutesByWeekday.length !== 7) problems.push("minutesByWeekday must have 7 entries (Monday to Sunday)");
  else a.minutesByWeekday.forEach((m, i) => { if (!Number.isFinite(m) || m < 0 || m > 480) problems.push(`minutesByWeekday[${i}] must be between 0 and 480`); });
  if (!Number.isFinite(a?.maxSessionMinutes) || a.maxSessionMinutes < 10 || a.maxSessionMinutes > 180) problems.push("maxSessionMinutes must be between 10 and 180");
  (a?.blackoutDates ?? []).forEach(d => badDate(`blackout date "${String(d)}"`, d));
  const seen = new Set<string>();
  for (const s of input.skills) {
    if (seen.has(s.id)) problems.push(`Duplicate skill id "${s.id}"`);
    seen.add(s.id);
    if (s.score !== null && (!Number.isFinite(s.score) || s.score < 0 || s.score > 100)) problems.push(`Score for "${s.id}" must be between 0 and 100`);
    if (s.lastAssessedOn !== null) badDate(`lastAssessedOn for "${s.id}"`, s.lastAssessedOn);
  }
  input.existingTasks.forEach(t => badDate(`scheduledDate for existing task "${t.id}"`, t.scheduledDate));
  return problems;
}

function sanitizeWeights(partial: Partial<PlannerWeights> | undefined): PlannerWeights {
  const d = DEFAULT_PLANNER_WEIGHTS;
  const p = partial ?? {};
  return {
    unknownGap: num(p.unknownGap, d.unknownGap, 0, 1000),
    prerequisiteBoost: num(p.prerequisiteBoost, d.prerequisiteBoost, 1, 10),
    deadlineBoost: num(p.deadlineBoost, d.deadlineBoost, 1, 10),
    deadlineUrgencyDays: Math.floor(num(p.deadlineUrgencyDays, d.deadlineUrgencyDays, 0, 365)),
    staleAssessmentDays: Math.floor(num(p.staleAssessmentDays, d.staleAssessmentDays, 0, 3650)),
    reviewIntervalDays: Math.floor(num(p.reviewIntervalDays, d.reviewIntervalDays, 0, 3650)),
    maxReschedules: Math.floor(num(p.maxReschedules, d.maxReschedules, 0, 10)),
    maxTasksPerDay: Math.floor(num(p.maxTasksPerDay, d.maxTasksPerDay, 0, 20)),
    focusSkills: Math.floor(num(p.focusSkills, d.focusSkills, 1, 10)),
    defaultTaskMinutes: Math.floor(num(p.defaultTaskMinutes, d.defaultTaskMinutes, 1, 180)),
    assessMinutes: Math.floor(num(p.assessMinutes, d.assessMinutes, 1, 180)),
    reviewMinutes: Math.floor(num(p.reviewMinutes, d.reviewMinutes, 1, 180)),
  };
}

/** Keeps only prerequisite edges between known skills that are not part of a cycle. */
function acyclicEdges(ids: Set<string>, deps: PlannerDependency[]): PlannerDependency[] {
  const edges = [...new Map(deps
    .filter(e => e.prerequisite_skill_id !== e.dependent_skill_id && ids.has(e.prerequisite_skill_id) && ids.has(e.dependent_skill_id))
    .map(e => [`${e.prerequisite_skill_id}>${e.dependent_skill_id}`, e])).values()]
    .sort((x, y) => cmp(x.prerequisite_skill_id, y.prerequisite_skill_id) || cmp(x.dependent_skill_id, y.dependent_skill_id));
  const next = new Map<string, string[]>();
  for (const e of edges) next.set(e.prerequisite_skill_id, [...(next.get(e.prerequisite_skill_id) ?? []), e.dependent_skill_id]);
  const reaches = (from: string, to: string) => {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length) {
      const id = stack.pop()!;
      if (id === to) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      stack.push(...(next.get(id) ?? []));
    }
    return false;
  };
  return edges.filter(e => !reaches(e.dependent_skill_id, e.prerequisite_skill_id));
}

type Entry = PlannerSkill & { priority: number; prerequisiteFor: string[]; rank: number; under: boolean };
type Draft = Omit<PlannedTask, "key" | "scheduledDate">;
type Lane = { entry: Entry; tier: 0 | 1; queue: Draft[]; placed: number };

function emptyPlan(notes: string[]): PlanOutput {
  return { tasks: [], droppedTaskIds: [], carriedTaskIds: [], summary: { totalMinutes: 0, capacityMinutes: 0, focusSkillIds: [], unknownSkillIds: [], notes } };
}

export function planLearning(input: PlannerInput): PlanOutput {
  const w = sanitizeWeights(input.weights);
  const todayMs = toMs(input.today);
  if (todayMs === null) return emptyPlan(["Start date is not a valid YYYY-MM-DD date, so nothing was planned"]);
  const today = input.today;
  const horizon = Math.floor(num(input.horizonDays, 7, 1, 14));
  const maxSession = Math.floor(num(input.availability?.maxSessionMinutes, 60, 10, 180));
  const minutesFor = (value: number) => Math.min(maxSession, Math.max(1, value));
  const blackout = new Set((input.availability?.blackoutDates ?? []).filter(d => toMs(d) !== null));
  const dates = Array.from({ length: horizon }, (_, i) => addDays(today, i));
  const capacity = new Map(dates.map(d => [d, blackout.has(d) ? 0 : Math.floor(num(input.availability?.minutesByWeekday?.[weekdayIndex(d)], 0, 0, 480))]));
  const capacityMinutes = [...capacity.values()].reduce((a, b) => a + b, 0);
  const notes: string[] = [];
  const daysSince = (date: IsoDate | null) => { const ms = toMs(date); return ms === null ? null : Math.round((todayMs - ms) / DAY_MS); };

  // Skills: sanitised, first occurrence of an id wins.
  const skills = new Map<string, PlannerSkill>();
  for (const s of input.skills) {
    if (skills.has(s.id)) continue;
    skills.set(s.id, {
      ...s,
      score: typeof s.score === "number" && Number.isFinite(s.score) ? num(s.score, 0, 0, 100) : null,
      target: num(s.target, 70, 0, 100),
      importance: num(s.importance, 1, 0, 10),
      lastAssessedOn: toMs(s.lastAssessedOn) === null ? null : s.lastAssessedOn,
    });
  }
  const edges = acyclicEdges(new Set(skills.keys()), input.dependencies);
  const ranked = rankLearningSkills([...skills.values()].map(({ id, name, score, target, importance }) => ({ id, name, score, target, importance })), edges);

  const deadlineMs = toMs(input.goalDeadline);
  const daysToDeadline = deadlineMs === null ? null : Math.round((deadlineMs - todayMs) / DAY_MS);
  const urgent = daysToDeadline !== null && daysToDeadline >= 0 && daysToDeadline <= w.deadlineUrgencyDays;
  if (urgent) notes.push(daysToDeadline === 0 ? "Goal deadline is today" : `Goal deadline in ${daysToDeadline} ${daysToDeadline === 1 ? "day" : "days"}`);

  const entries: Entry[] = ranked.map((r, rank) => {
    const s = skills.get(r.id)!;
    const under = s.score === null || s.score < s.target;
    const gap = s.score === null ? w.unknownGap : Math.max(0, s.target - s.score);
    const priority = under ? gap * Math.max(0.1, s.importance) * (r.prerequisiteFor.length ? w.prerequisiteBoost : 1) * (urgent ? w.deadlineBoost : 1) : 0;
    return { ...s, priority, prerequisiteFor: r.prerequisiteFor, rank, under };
  });
  const byPriority = (a: Entry, b: Entry) => b.priority - a.priority || a.rank - b.rank;
  const focus = entries.filter(e => e.under).sort(byPriority).slice(0, w.focusSkills);
  const needsReview = (e: Entry) => { const age = daysSince(e.lastAssessedOn); return !e.under && (age === null || age > w.reviewIntervalDays); };
  const reviews = entries.filter(needsReview).sort((a, b) => a.rank - b.rank).slice(0, w.focusSkills);
  const unknownSkillIds = entries.filter(e => e.score === null).map(e => e.id);

  // Resources and completed work.
  const resourceById = new Map(input.resources.map(r => [r.id, r]));
  const doneResources = new Set(input.existingTasks.filter(t => t.status === "done" && t.kind === "learn" && t.resourceId).map(t => t.resourceId));
  const openResources = (skillId: string): PlannerResource[] => input.resources
    .filter(r => r.skillId === skillId && !r.completed && !doneResources.has(r.id))
    .sort((a, b) => a.sortOrder - b.sortOrder || cmp(a.id, b.id));

  const make = (kind: PlannerTaskKind, e: Entry, res: PlannerResource | null, reason: string): Draft => {
    const raw = kind === "learn" && res ? num(res.minutes, w.defaultTaskMinutes, 0, Infinity) : kind === "assess" ? w.assessMinutes : kind === "review" ? w.reviewMinutes : w.defaultTaskMinutes;
    const minutes = minutesFor(kind === "learn" && res ? Math.max(10, raw) : raw);
    const chunked = kind === "learn" && res !== null && raw > maxSession;
    const title = kind === "assess" ? `Quick check: ${e.name}`
      : kind === "review" ? `Review: ${e.name}`
        : kind === "practice" ? `Practice: ${e.name}`
          : res ? `${chunked ? "Continue" : "Learn"}: ${res.title}` : `Learn the basics of ${e.name}`;
    const priority = kind === "review" ? 0.05 * Math.max(0.1, e.importance) : e.priority;
    return { kind, skillId: e.id, skillName: e.name, resourceId: res?.id ?? null, title, minutes, priority: round2(priority), reason, carriedFromTaskId: null, rescheduleCount: 0 };
  };

  const candidatesFor = (e: Entry, lane: 0 | 1): Draft[] => {
    const age = daysSince(e.lastAssessedOn);
    const unknown = e.score === null;
    if (lane === 1) return [make("review", e, null, age === null ? "No assessment date on record — a light review keeps it fresh" : `Light review — last checked ${age} days ago`)];
    const score = e.score === null ? 0 : Math.round(e.score);
    const gapReason = e.prerequisiteFor.length ? `Prerequisite for ${e.prerequisiteFor.join(", ")}`
      : unknown ? (e.assessable ? "Baseline unknown — learning follows your first check" : "Cannot be quiz-assessed — start by learning the basics")
        : `${focus[0]?.id === e.id ? "Largest gap" : "Gap"} to target (score ${score} → ${Math.round(e.target)})`;
    const out: Draft[] = [];
    if (e.assessable && (unknown || age === null || age > w.staleAssessmentDays)) {
      out.push(make("assess", e, null, unknown ? "No assessment evidence yet — a short check sets your baseline"
        : age === null ? "No dated assessment on record — a quick check confirms your level" : `Last check was ${age} days ago — a refresh shows progress`));
    }
    const resources = openResources(e.id).slice(0, MAX_LEARN_PER_SKILL);
    for (const res of resources) out.push(make("learn", e, res, gapReason));
    if (!resources.length && unknown && !e.assessable) out.push(make("learn", e, null, gapReason));
    else if (!resources.length) out.push(make("practice", e, null, "No learning resources left — practise it directly"));
    else if (!unknown && e.assessable) out.push(make("practice", e, null, `Apply what you learned (score ${score} → ${Math.round(e.target)})`));
    return out;
  };

  const lanes: Lane[] = [...focus.map(e => ({ entry: e, tier: 0 as const })), ...reviews.map(e => ({ entry: e, tier: 1 as const }))]
    .map(({ entry, tier }) => ({ entry, tier, queue: candidatesFor(entry, tier), placed: 0 }));
  const laneBySkill = new Map(lanes.map(l => [l.entry.id, l]));
  const sig = (d: { kind: string; skillId: string; resourceId: string | null }) => `${d.kind}:${d.skillId}:${d.resourceId ?? "-"}`;

  // Missed-task carry-forward.
  const missed = input.existingTasks
    .filter((t: ExistingTask) => t.status === "pending" && toMs(t.scheduledDate) !== null && t.scheduledDate < today)
    .sort((a, b) => cmp(a.scheduledDate, b.scheduledDate) || cmp(a.id, b.id));
  const droppedTaskIds: string[] = [];
  const carriedSources = new Map<string, string>(); // draft signature -> carried task id
  const carriedDrafts = new Map<Lane, Draft[]>();
  const seenSigs = new Set<string>();
  for (const t of missed) {
    const lane = laneBySkill.get(t.skillId);
    const count = Math.max(0, Math.floor(num(t.rescheduleCount, 0, 0, 1000)));
    const candidate = lane?.queue.find(d => sig(d) === sig(t));
    const res = t.resourceId ? resourceById.get(t.resourceId) : undefined;
    const relevant = !!lane && !seenSigs.has(sig(t)) && (t.kind === "learn"
      ? !t.resourceId || (!!res && res.skillId === t.skillId && !res.completed && !doneResources.has(res.id))
      : t.kind !== "assess" || !!candidate);
    if (!lane || count >= w.maxReschedules || !relevant) { droppedTaskIds.push(t.id); continue; }
    seenSigs.add(sig(t));
    const reason = `Carried over from a missed session (${count + 1} of ${w.maxReschedules})`;
    const base = candidate ?? make(t.kind, lane.entry, res ?? null, reason);
    if (candidate) lane.queue.splice(lane.queue.indexOf(candidate), 1);
    const draft: Draft = { ...base, priority: round2(base.priority * 1.1), reason, carriedFromTaskId: t.id, rescheduleCount: count + 1 };
    carriedDrafts.set(lane, [...(carriedDrafts.get(lane) ?? []), draft]);
    carriedSources.set(sig(draft), t.id);
  }
  for (const [lane, drafts] of carriedDrafts) lane.queue.unshift(...drafts);

  // Scheduling: prerequisites first, carried work first, then interleave lanes by fewest placed / priority.
  const focusIds = new Set(focus.map(e => e.id));
  const prerequisites = (skillId: string) => edges
    .filter(e => e.dependent_skill_id === skillId && focusIds.has(e.prerequisite_skill_id)).map(e => e.prerequisite_skill_id);
  const firstDate = new Map<string, IsoDate>();
  const tasks: PlannedTask[] = [];
  const usedKeys = new Set<string>();
  let skippedDuplicates = 0;
  const ready = (lane: Lane, remaining: number) => {
    const head = lane.queue[0];
    if (!head || head.minutes > remaining) return false;
    return (head.kind !== "learn" && head.kind !== "practice") || prerequisites(head.skillId).every(id => firstDate.has(id));
  };
  const order = (a: Lane, b: Lane) =>
    Number(b.queue[0].carriedFromTaskId !== null) - Number(a.queue[0].carriedFromTaskId !== null)
    || a.tier - b.tier || a.placed - b.placed || byPriority(a.entry, b.entry);
  for (const date of dates) {
    let remaining = capacity.get(date) ?? 0;
    let count = 0;
    while (count < w.maxTasksPerDay) {
      const lane = lanes.filter(l => ready(l, remaining)).sort(order)[0];
      if (!lane) break;
      const draft = lane.queue.shift()!;
      const key = `${draft.kind}:${draft.skillId}:${draft.resourceId ?? "-"}:${date}`;
      if (usedKeys.has(key)) { skippedDuplicates += 1; continue; }
      usedKeys.add(key);
      tasks.push({ ...draft, key, scheduledDate: date });
      if (!firstDate.has(draft.skillId)) firstDate.set(draft.skillId, date);
      lane.placed += 1;
      remaining -= draft.minutes;
      count += 1;
    }
  }

  const carriedTaskIds: string[] = [];
  let unplaced = skippedDuplicates;
  for (const lane of lanes) {
    for (const d of lane.queue) {
      unplaced += 1;
      if (d.carriedFromTaskId) droppedTaskIds.push(d.carriedFromTaskId);
    }
  }
  for (const t of tasks) if (t.carriedFromTaskId) carriedTaskIds.push(t.carriedFromTaskId);
  if (capacityMinutes === 0) notes.push("No study time is available in this period, so nothing was scheduled");
  else if (unplaced > 0) notes.push(`${unplaced} ${unplaced === 1 ? "task" : "tasks"} did not fit your available time`);

  tasks.sort((a, b) => cmp(a.scheduledDate, b.scheduledDate) || b.priority - a.priority || cmp(a.key, b.key));
  return {
    tasks,
    droppedTaskIds,
    carriedTaskIds,
    summary: {
      totalMinutes: tasks.reduce((sum, t) => sum + t.minutes, 0),
      capacityMinutes,
      focusSkillIds: focus.map(e => e.id),
      unknownSkillIds,
      notes,
    },
  };
}
