import { strict as assert } from "node:assert";
import { test } from "node:test";
import { DEFAULT_PLANNER_WEIGHTS, addDays, planLearning, validatePlannerInput, weekdayIndex } from "../lib/agent/planner";
import type { ExistingTask, PlannedTask, PlannerInput, PlannerResource, PlannerSkill } from "../lib/agent/plannerTypes";

const TODAY = "2026-12-07"; // Monday
const RECENT = "2026-12-01";

const skill = (id: string, score: number | null, extra: Partial<PlannerSkill> = {}): PlannerSkill => ({
  id, name: `Skill ${id}`, score, target: 70, importance: 1, assessable: true, lastAssessedOn: RECENT, ...extra,
});
const resource = (id: string, skillId: string, sortOrder: number, extra: Partial<PlannerResource> = {}): PlannerResource => ({
  id, skillId, title: `Resource ${id}`, url: null, minutes: 30, completed: false, sortOrder, ...extra,
});
const input = (extra: Partial<PlannerInput> = {}): PlannerInput => ({
  today: TODAY, horizonDays: 7, level: "foundation", goalDeadline: null,
  skills: [skill("a", 40), skill("b", 55), skill("c", 20)],
  dependencies: [],
  resources: ["a", "b", "c"].flatMap(s => [1, 2, 3].map(n => resource(`${s}${n}`, s, n))),
  availability: { minutesByWeekday: [60, 60, 60, 60, 60, 60, 60], maxSessionMinutes: 60, blackoutDates: [] },
  existingTasks: [], ...extra,
});
const existing = (id: string, extra: Partial<ExistingTask> = {}): ExistingTask => ({
  id, kind: "learn", skillId: "a", resourceId: "a1", scheduledDate: "2026-12-05", minutes: 30, status: "pending", rescheduleCount: 0, ...extra,
});
const byDate = (tasks: PlannedTask[]) => {
  const map = new Map<string, PlannedTask[]>();
  for (const t of tasks) map.set(t.scheduledDate, [...(map.get(t.scheduledDate) ?? []), t]);
  return map;
};
const minutes = (tasks: { minutes: number }[]) => tasks.reduce((sum, t) => sum + t.minutes, 0);

test("default weights match the contract", () => {
  assert.equal(DEFAULT_PLANNER_WEIGHTS.unknownGap, 100);
  assert.equal(DEFAULT_PLANNER_WEIGHTS.maxReschedules, 2);
  assert.equal(DEFAULT_PLANNER_WEIGHTS.focusSkills, 3);
});

test("planning is deterministic", () => {
  const first = planLearning(input());
  assert.deepEqual(planLearning(input()), first);
  assert.deepEqual(planLearning(structuredClone(input())), first);
  assert.ok(first.tasks.length > 0);
});

test("unknown assessable skills start with an assess task and are not treated as low proficiency", () => {
  const plan = planLearning(input({ skills: [skill("u", null), skill("k", 30)] , resources: [resource("u1", "u", 1), resource("k1", "k", 1)] }));
  const unknownTasks = plan.tasks.filter(t => t.skillId === "u");
  assert.equal(unknownTasks[0].kind, "assess");
  assert.match(unknownTasks[0].reason, /evidence/i);
  assert.deepEqual(plan.summary.unknownSkillIds, ["u"]);
  assert.ok(plan.summary.focusSkillIds.includes("u"));
  assert.ok(unknownTasks[0].priority >= Math.max(...plan.tasks.filter(t => t.skillId === "k").map(t => t.priority)));
  assert.equal(plan.tasks.filter(t => t.skillId === "u" && t.kind === "assess").length, 1);
});

test("non-assessable unknown skills get a learn task instead of assess", () => {
  const plan = planLearning(input({ skills: [skill("n", null, { assessable: false })], resources: [resource("n1", "n", 1)] }));
  assert.equal(plan.tasks[0].kind, "learn");
  assert.match(plan.tasks[0].reason, /cannot be quiz-assessed/i);
  assert.ok(!plan.tasks.some(t => t.kind === "assess"));
  assert.deepEqual(plan.summary.unknownSkillIds, ["n"]);
  const bare = planLearning(input({ skills: [skill("n", null, { assessable: false })], resources: [] }));
  assert.equal(bare.tasks[0].kind, "learn");
  assert.equal(bare.tasks[0].resourceId, null);
});

test("daily capacity and maxTasksPerDay are never exceeded", () => {
  const minutesByWeekday: PlannerInput["availability"]["minutesByWeekday"] = [45, 60, 20, 0, 90, 30, 0];
  const plan = planLearning(input({ availability: { minutesByWeekday, maxSessionMinutes: 60, blackoutDates: [] }, weights: { maxTasksPerDay: 2 } }));
  for (const [date, tasks] of byDate(plan.tasks)) {
    assert.ok(minutes(tasks) <= minutesByWeekday[weekdayIndex(date)], date);
    assert.ok(tasks.length <= 2, date);
  }
  assert.equal(plan.summary.capacityMinutes, 245);
  assert.equal(plan.summary.totalMinutes, minutes(plan.tasks));
  assert.ok(plan.summary.notes.some(n => /did not fit/.test(n)));
});

test("maxSessionMinutes is respected and long resources become one chunk", () => {
  const plan = planLearning(input({
    skills: [skill("a", 30)],
    resources: [resource("long", "a", 1, { minutes: 120 }), resource("tiny", "a", 2, { minutes: 3 })],
    availability: { minutesByWeekday: [120, 120, 120, 120, 120, 120, 120], maxSessionMinutes: 45, blackoutDates: [] },
  }));
  assert.ok(plan.tasks.every(t => t.minutes <= 45));
  const long = plan.tasks.find(t => t.resourceId === "long")!;
  assert.equal(long.minutes, 45);
  assert.match(long.title, /^Continue: /);
  assert.equal(plan.tasks.filter(t => t.resourceId === "long").length, 1);
  assert.equal(plan.tasks.find(t => t.resourceId === "tiny")!.minutes, 10);
});

test("blackout dates have no tasks", () => {
  const plan = planLearning(input({ availability: { minutesByWeekday: [60, 60, 60, 60, 60, 60, 60], maxSessionMinutes: 60, blackoutDates: ["2026-12-08", "2026-12-09"] } }));
  assert.ok(!plan.tasks.some(t => t.scheduledDate === "2026-12-08" || t.scheduledDate === "2026-12-09"));
  assert.equal(plan.summary.capacityMinutes, 300);
});

test("zero availability yields no tasks and a note", () => {
  const plan = planLearning(input({ availability: { minutesByWeekday: [0, 0, 0, 0, 0, 0, 0], maxSessionMinutes: 60, blackoutDates: [] } }));
  assert.deepEqual(plan.tasks, []);
  assert.equal(plan.summary.capacityMinutes, 0);
  assert.ok(plan.summary.notes.some(n => /no study time/i.test(n)));
});

test("completed resources are never scheduled", () => {
  const plan = planLearning(input({
    resources: [resource("a1", "a", 1, { completed: true }), resource("a2", "a", 2), resource("a3", "a", 3)],
    existingTasks: [existing("done-1", { resourceId: "a2", status: "done", scheduledDate: "2026-12-06" })],
  }));
  const planned = plan.tasks.filter(t => t.skillId === "a" && t.kind === "learn").map(t => t.resourceId);
  assert.deepEqual(planned, ["a3"]);
});

test("learn tasks follow resource sort order", () => {
  const plan = planLearning(input({ skills: [skill("a", 30)], resources: [resource("z", "a", 2), resource("y", "a", 1)] }));
  assert.deepEqual(plan.tasks.filter(t => t.kind === "learn").map(t => t.resourceId), ["y", "z"]);
});

test("prerequisite skills start before their dependents", () => {
  const plan = planLearning(input({
    skills: [skill("pre", 20), skill("dep", 10, { importance: 2 })],
    dependencies: [{ prerequisite_skill_id: "pre", dependent_skill_id: "dep" }],
    resources: [resource("p1", "pre", 1), resource("d1", "dep", 1), resource("d2", "dep", 2)],
    availability: { minutesByWeekday: [30, 30, 30, 30, 30, 30, 30], maxSessionMinutes: 60, blackoutDates: [] },
  }));
  const preFirst = plan.tasks.find(t => t.skillId === "pre")!;
  const depStudy = plan.tasks.filter(t => t.skillId === "dep" && (t.kind === "learn" || t.kind === "practice"));
  assert.ok(depStudy.length > 0);
  assert.ok(depStudy.every(t => t.scheduledDate >= preFirst.scheduledDate));
  assert.ok(plan.tasks.indexOf(preFirst) < plan.tasks.indexOf(depStudy[0]));
  assert.match(preFirst.reason, /Prerequisite for Skill dep/);
});

test("dependency cycles do not break planning", () => {
  const plan = planLearning(input({
    dependencies: [
      { prerequisite_skill_id: "a", dependent_skill_id: "b" },
      { prerequisite_skill_id: "b", dependent_skill_id: "a" },
      { prerequisite_skill_id: "c", dependent_skill_id: "c" },
      { prerequisite_skill_id: "c", dependent_skill_id: "ghost" },
    ],
  }));
  assert.ok(plan.tasks.some(t => t.skillId === "a"));
  assert.ok(plan.tasks.some(t => t.skillId === "b"));
  assert.deepEqual(validatePlannerInput(input({ dependencies: [{ prerequisite_skill_id: "a", dependent_skill_id: "b" }, { prerequisite_skill_id: "b", dependent_skill_id: "a" }] })), []);
});

test("missed pending tasks are carried forward with an incremented count", () => {
  const plan = planLearning(input({ existingTasks: [existing("old-1")] }));
  const carried = plan.tasks.find(t => t.carriedFromTaskId === "old-1")!;
  assert.equal(carried.rescheduleCount, 1);
  assert.equal(carried.kind, "learn");
  assert.equal(carried.resourceId, "a1");
  assert.match(carried.reason, /Carried over from a missed session \(1 of 2\)/);
  assert.deepEqual(plan.carriedTaskIds, ["old-1"]);
  assert.deepEqual(plan.droppedTaskIds, []);
  assert.equal(plan.tasks.filter(t => t.kind === "learn" && t.resourceId === "a1").length, 1);
  assert.equal(carried.scheduledDate, TODAY);
});

test("tasks at maxReschedules and irrelevant tasks are dropped", () => {
  const plan = planLearning(input({
    resources: [resource("a1", "a", 1), resource("a2", "a", 2, { completed: true })],
    existingTasks: [
      existing("max", { rescheduleCount: 2 }),
      existing("finished", { resourceId: "a2" }),
      existing("unplanned", { skillId: "zzz", resourceId: null }),
      existing("future", { scheduledDate: "2026-12-09" }),
      existing("skipped", { status: "skipped" }),
    ],
  }));
  assert.deepEqual([...plan.droppedTaskIds].sort(), ["finished", "max", "unplanned"]);
  assert.deepEqual(plan.carriedTaskIds, []);
  assert.ok(!plan.tasks.some(t => t.carriedFromTaskId));
});

test("carried tasks that do not fit the horizon are dropped", () => {
  const plan = planLearning(input({
    availability: { minutesByWeekday: [0, 0, 0, 0, 0, 0, 0], maxSessionMinutes: 60, blackoutDates: [] },
    existingTasks: [existing("old-1")],
  }));
  assert.deepEqual(plan.droppedTaskIds, ["old-1"]);
  assert.deepEqual(plan.carriedTaskIds, []);
});

test("repeated replans after missing everything never exceed capacity or carry forever", () => {
  let today = TODAY;
  let previous: ExistingTask[] = [];
  let sawDrop = false;
  for (let day = 0; day < 4; day += 1) {
    const plan = planLearning(input({ today, horizonDays: 3, existingTasks: previous }));
    assert.ok(minutes(plan.tasks) <= plan.summary.capacityMinutes, `day ${day}`);
    assert.ok(plan.tasks.every(t => t.rescheduleCount <= 2));
    if (day === 3) sawDrop = plan.droppedTaskIds.length > 0;
    previous = plan.tasks.map((t, i) => ({
      id: `t${day}-${i}`, kind: t.kind, skillId: t.skillId, resourceId: t.resourceId, scheduledDate: t.scheduledDate,
      minutes: t.minutes, status: "pending" as const, rescheduleCount: t.rescheduleCount,
    }));
    today = addDays(today, 1);
  }
  assert.ok(sawDrop);
});

test("a nearby goal deadline boosts priority and adds a note", () => {
  const plain = planLearning(input());
  const urgent = planLearning(input({ goalDeadline: addDays(TODAY, 10) }));
  assert.ok(urgent.summary.notes.includes("Goal deadline in 10 days"));
  assert.ok(!plain.summary.notes.some(n => /deadline/i.test(n)));
  assert.equal(urgent.tasks[0].priority, Math.round(plain.tasks[0].priority * 1.25 * 100) / 100);
  const far = planLearning(input({ goalDeadline: addDays(TODAY, 90) }));
  assert.deepEqual(far.tasks, plain.tasks);
});

test("a stale assessment produces an assess task", () => {
  const plan = planLearning(input({ skills: [skill("a", 50, { lastAssessedOn: "2026-10-01" })] }));
  const assess = plan.tasks.filter(t => t.kind === "assess");
  assert.equal(assess.length, 1);
  assert.equal(assess[0].minutes, 15);
  assert.match(assess[0].reason, /days ago/);
  assert.equal(assess[0].scheduledDate, plan.tasks[0].scheduledDate);
  const fresh = planLearning(input({ skills: [skill("a", 50)] }));
  assert.ok(!fresh.tasks.some(t => t.kind === "assess"));
});

test("at-target stale skills get a lower-priority review", () => {
  const plan = planLearning(input({ skills: [skill("a", 40), skill("r", 90, { lastAssessedOn: null })] }));
  const review = plan.tasks.filter(t => t.kind === "review");
  assert.equal(review.length, 1);
  assert.equal(review[0].skillId, "r");
  assert.equal(review[0].minutes, 15);
  const gap = plan.tasks.filter(t => t.skillId === "a");
  assert.ok(gap.every(t => t.priority > review[0].priority));
  assert.ok(!plan.summary.focusSkillIds.includes("r"));
  assert.ok(planLearning(input({ skills: [skill("r", 90)] })).tasks.length === 0);
});

test("focus skills are interleaved instead of scheduled one after another", () => {
  const plan = planLearning(input({ availability: { minutesByWeekday: [90, 90, 90, 90, 90, 90, 90], maxSessionMinutes: 60, blackoutDates: [] } }));
  const firstDay = plan.tasks.filter(t => t.scheduledDate === TODAY);
  assert.equal(firstDay.length, 3);
  assert.equal(new Set(firstDay.map(t => t.skillId)).size, 3);
  assert.deepEqual(plan.summary.focusSkillIds, ["c", "a", "b"]);
  const lanes = ["a", "b", "c"].map(id => plan.tasks.filter(t => t.skillId === id).map(t => t.kind));
  for (const kinds of lanes) assert.ok(kinds.indexOf("practice") === -1 || kinds.indexOf("practice") > kinds.lastIndexOf("learn"));
});

test("keys are unique and follow the documented format", () => {
  const plan = planLearning(input({ existingTasks: [existing("old-1")], skills: [skill("a", 40), skill("u", null), skill("r", 95, { lastAssessedOn: null })] }));
  assert.ok(plan.tasks.length > 3);
  for (const t of plan.tasks) assert.equal(t.key, `${t.kind}:${t.skillId}:${t.resourceId ?? "-"}:${t.scheduledDate}`);
  assert.equal(new Set(plan.tasks.map(t => t.key)).size, plan.tasks.length);
  const sorted = [...plan.tasks].sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || b.priority - a.priority || a.key.localeCompare(b.key));
  assert.deepEqual(plan.tasks, sorted);
  assert.ok(plan.tasks.every(t => Number.isInteger(Math.round(t.priority * 100)) && t.priority === Math.round(t.priority * 100) / 100));
});

test("only planned skills are used and unknown references are ignored", () => {
  const plan = planLearning(input({
    resources: [resource("x1", "ghost", 1), resource("a1", "a", 1)],
    dependencies: [{ prerequisite_skill_id: "ghost", dependent_skill_id: "a" }],
  }));
  assert.ok(plan.tasks.every(t => ["a", "b", "c"].includes(t.skillId)));
  assert.ok(!plan.tasks.some(t => t.resourceId === "x1"));
});

test("addDays and weekdayIndex handle month, year and leap boundaries", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
  assert.equal(addDays("2024-02-28", 1), "2024-02-29");
  assert.equal(addDays("2024-02-29", 1), "2024-03-01");
  assert.equal(addDays("2023-02-28", 1), "2023-03-01");
  assert.equal(addDays("2026-01-31", 1), "2026-02-01");
  assert.equal(addDays("2026-12-07", 14), "2026-12-21");
  assert.equal(addDays("2026-12-07", 0), "2026-12-07");
  assert.equal(weekdayIndex("2026-12-07"), 0);
  assert.equal(weekdayIndex("2026-12-13"), 6);
  assert.equal(weekdayIndex("2024-02-29"), 3);
  assert.equal(weekdayIndex("2027-01-01"), 4);
  assert.throws(() => addDays("2026-02-30", 1), RangeError);
});

test("validatePlannerInput reports readable problems", () => {
  assert.deepEqual(validatePlannerInput(input()), []);
  const bad = input({
    today: "2026-13-01",
    horizonDays: 20,
    goalDeadline: "soon",
    skills: [skill("a", 120), skill("a", 10), skill("b", null, { lastAssessedOn: "yesterday" })],
    availability: { minutesByWeekday: [600, 60, -5, 60, 60, 60, 60], maxSessionMinutes: 5, blackoutDates: ["2026-02-30"] },
    existingTasks: [existing("t1", { scheduledDate: "bad" })],
  });
  const problems = validatePlannerInput(bad).join("\n");
  for (const pattern of [/today/, /horizonDays/, /goalDeadline/, /Duplicate skill id "a"/, /Score for "a"/, /lastAssessedOn for "b"/, /minutesByWeekday\[0\]/, /minutesByWeekday\[2\]/, /maxSessionMinutes/, /blackout date/, /existing task "t1"/]) {
    assert.match(problems, pattern);
  }
});

test("out-of-range inputs are clamped without throwing", () => {
  const plan = planLearning(input({
    horizonDays: 99,
    skills: [skill("a", 150), skill("b", -20), skill("c", Number.NaN), skill("a", 5)],
    availability: { minutesByWeekday: [9999, Number.NaN, -10, 60, 60, 60, 60], maxSessionMinutes: 5, blackoutDates: ["nope"] },
    weights: { maxTasksPerDay: 500, focusSkills: Number.NaN, defaultTaskMinutes: undefined },
  }));
  assert.ok(new Set(plan.tasks.map(t => t.scheduledDate)).size <= 14);
  assert.ok(plan.tasks.every(t => t.scheduledDate >= TODAY && t.scheduledDate <= addDays(TODAY, 13)));
  assert.ok(plan.tasks.every(t => t.minutes <= 10));
  assert.ok(plan.summary.capacityMinutes <= 14 * 480);
  assert.deepEqual(plan.summary.unknownSkillIds, ["c"]);
  const invalid = planLearning(input({ today: "garbage" }));
  assert.deepEqual(invalid.tasks, []);
  assert.ok(invalid.summary.notes.length > 0);
});
