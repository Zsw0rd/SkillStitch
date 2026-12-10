import test from "node:test";
import assert from "node:assert/strict";
import { buildDailySlots, dailyLength, profileRecommendations } from "../lib/dailyBlueprint";
import type { LearningProfileResult, SkillSummary } from "../lib/learningProfile";
import { loadDueReviews, loadRecentMisses } from "../lib/learningEvidence";
import type { LearningSkill } from "../lib/localMl";

const skill = (id: string, score: number | null, target = 70): LearningSkill => ({ id, name: id, score, target, importance: 1 });
const skills = [skill("a", 20), skill("b", 40), skill("c", 60), skill("d", 90), skill("e", 95)];
const isObjective = (k: string) => k.startsWith("obj.");
const misses = [
  { objectiveId: "obj.m1", skillId: "a", lastMissAt: "2026-12-01T00:00:00Z" },
  { objectiveId: "obj.m2", skillId: "b", lastMissAt: "2026-12-05T00:00:00Z" },
];
const due = [
  { reviewKey: "obj.r1", skillId: "c", dueAt: "2026-12-09T00:00:00Z" },
  { reviewKey: "obj.r2", skillId: "d", dueAt: "2026-12-08T00:00:00Z" },
  { reviewKey: "fam-xyz", skillId: "d", dueAt: "2026-12-08T00:00:00Z" },
  { reviewKey: "obj.m1", skillId: "a", dueAt: "2026-12-08T00:00:00Z" },
];
const count = (r: NonNullable<ReturnType<typeof buildDailySlots>>, kind: string) => r.slots.find(s => s.kind === kind)?.count ?? 0;

test("flag off produces no slots; length stays 10", () => {
  assert.equal(buildDailySlots({ enabled: false, skills, misses, dueReviews: due, length: 12, isObjective }), null);
  assert.equal(dailyLength(false, { LEARNING_V2_DAILY_LENGTH: "15" }), 10);
});

test("daily length is clamped to 10..15 with default 12 when on", () => {
  assert.equal(dailyLength(true, {}), 12);
  assert.equal(dailyLength(true, { LEARNING_V2_DAILY_LENGTH: "3" }), 10);
  assert.equal(dailyLength(true, { LEARNING_V2_DAILY_LENGTH: "99" }), 15);
  assert.equal(dailyLength(true, { LEARNING_V2_DAILY_LENGTH: "nope" }), 12);
});

test("ratios 40/20/20/20 of 10 when every source has enough", () => {
  const manyMisses = Array.from({ length: 5 }, (_, i) => ({ objectiveId: `obj.m${i}`, skillId: "a", lastMissAt: `2026-12-0${i + 1}T00:00:00Z` }));
  const manyDue = Array.from({ length: 5 }, (_, i) => ({ reviewKey: `obj.r${i}`, skillId: "c", dueAt: `2026-12-0${i + 1}T00:00:00Z` }));
  const r = buildDailySlots({ enabled: true, skills, misses: manyMisses, dueReviews: manyDue, length: 10, isObjective })!;
  assert.deepEqual(r.blueprint, { weakness: 4, misunderstood: 2, retention: 2, challenge: 2 });
  assert.equal(r.slots.reduce((a, s) => a + s.count, 0), 10);
});

test("weakness skills are the top three build-lane skills by gap; challenge uses met skills at +1", () => {
  const r = buildDailySlots({ enabled: true, skills, misses, dueReviews: due, length: 10, isObjective })!;
  assert.deepEqual(r.slots.find(s => s.kind === "weakness")!.skill_ids, ["a", "b", "c"]);
  const challenge = r.slots.find(s => s.kind === "challenge")!;
  assert.deepEqual(challenge.skill_ids?.sort(), ["d", "e"]);
  assert.equal(challenge.difficulty_delta, 1);
});

test("challenge falls back to the top build skill at +1 when nothing is met", () => {
  const r = buildDailySlots({ enabled: true, skills: [skill("a", 10), skill("b", 30)], length: 10, isObjective })!;
  const challenge = r.slots.find(s => s.kind === "challenge")!;
  assert.deepEqual(challenge.skill_ids, ["a"]);
  assert.equal(challenge.difficulty_delta, 1);
});

test("with no reviews due, retention capacity is redistributed (weakness first)", () => {
  const r = buildDailySlots({ enabled: true, skills, misses, dueReviews: [], length: 10, isObjective })!;
  assert.equal(count(r, "retention"), 0);
  assert.equal(r.slots.reduce((a, s) => a + s.count, 0), 10);
  assert.equal(count(r, "misunderstood"), 2);
  assert.equal(count(r, "weakness"), 6);
});

test("retention uses objective keys only and skips objectives already in the misunderstood slot", () => {
  const r = buildDailySlots({ enabled: true, skills, misses, dueReviews: due, length: 10, isObjective })!;
  assert.deepEqual(r.slots.find(s => s.kind === "retention")!.objective_ids?.sort(), ["obj.r1", "obj.r2"]);
  assert.deepEqual(r.slots.find(s => s.kind === "misunderstood")!.objective_ids, ["obj.m2", "obj.m1"]);
});

test("missed objectives that are not taxonomy objectives are ignored", () => {
  const r = buildDailySlots({ enabled: true, skills, misses: [{ objectiveId: "git-01", skillId: "a", lastMissAt: "2026-12-01T00:00:00Z" }], dueReviews: [], length: 10, isObjective })!;
  assert.equal(count(r, "misunderstood"), 0);
});

test("plan recommendations take precedence over legacy scores", () => {
  const rec = (id: string, lane: any, priority: number) => ({ id, name: id, lane, priority, reason: "", prerequisiteFor: [], blockedBy: [] });
  const r = buildDailySlots({ enabled: true, skills, recommendations: [rec("e", "build", 50), rec("d", "met", -1), rec("a", "met", -1)], length: 10, isObjective })!;
  assert.deepEqual(r.slots.find(s => s.kind === "weakness")!.skill_ids, ["e"]);
});

test("V2 profile lanes feed the slots; unavailable or plan-less profiles fall back to legacy lanes", () => {
  assert.equal(profileRecommendations(null), undefined);
  assert.equal(profileRecommendations({ available: false }), undefined);
  const summary = (skillId: string, plan: SkillSummary["plan"]) => ({ skillId, plan }) as SkillSummary;
  assert.equal(profileRecommendations({ available: true, version: "t", skills: [summary("a", null)] }), undefined);
  // Legacy scores say "a" is the weakest; the V2 profile says only "d" (legacy 90) still needs building.
  const profile: LearningProfileResult = { available: true, version: "t", skills: [
    summary("a", { lane: "maintain", priority: 5, reason: "x" }),
    summary("d", { lane: "build", priority: 80, reason: "x" }),
    summary("e", null),
  ] };
  const recommendations = profileRecommendations(profile)!;
  assert.deepEqual(recommendations, [{ id: "a", lane: "maintain", priority: 5 }, { id: "d", lane: "build", priority: 80 }]);
  const r = buildDailySlots({ enabled: true, skills, recommendations, length: 10, isObjective })!;
  assert.deepEqual(r.slots.find(slot => slot.kind === "weakness")?.skill_ids, ["d"]);
  assert.deepEqual(r.slots.find(slot => slot.kind === "challenge")?.skill_ids, ["a"]);
});

test("slot counts never exceed length and total at most 4 slots", () => {
  for (const length of [10, 12, 15]) {
    const r = buildDailySlots({ enabled: true, skills, misses, dueReviews: due, length, isObjective })!;
    assert.ok(r.slots.length <= 4 && r.slots.reduce((a, s) => a + s.count, 0) <= length);
  }
});

test("evidence loaders are best-effort and tolerate null/failing clients", async () => {
  assert.deepEqual(await loadRecentMisses(null, "u"), []);
  assert.deepEqual(await loadDueReviews(null, "u"), []);
  const failing = { from() { throw new Error("boom"); } } as any;
  assert.deepEqual(await loadRecentMisses(failing, "u"), []);
  assert.deepEqual(await loadDueReviews(failing, "u"), []);
});

test("recent misses drop objectives answered correctly afterwards", async () => {
  const rows = [
    { objective_id: "obj.x", skill_id: "a", is_correct: false, answered_at: "2026-12-01T00:00:00Z" },
    { objective_id: "obj.x", skill_id: "a", is_correct: true, answered_at: "2026-12-02T00:00:00Z" },
    { objective_id: "obj.y", skill_id: "b", is_correct: true, answered_at: "2026-12-01T00:00:00Z" },
    { objective_id: "obj.y", skill_id: "b", is_correct: false, answered_at: "2026-12-03T00:00:00Z" },
  ];
  const chain: any = { select: () => chain, eq: () => chain, not: () => chain, gte: () => chain, order: () => chain, limit: () => Promise.resolve({ data: rows, error: null }) };
  const out = await loadRecentMisses({ from: () => chain } as any, "u", new Date("2026-12-10T00:00:00Z"));
  assert.deepEqual(out.map(m => m.objectiveId), ["obj.y"]);
});
