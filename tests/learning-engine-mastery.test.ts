import test from "node:test";
import assert from "node:assert/strict";
import { estimateMastery, estimateRetention, buildSkillProfile } from "../lib/learningEngine/mastery";
import { dueReviews, scheduleAfterAnswer } from "../lib/learningEngine/repetition";
import { learningFlags } from "../lib/learningEngine/flags";
import type { EvidenceItem, ReviewState } from "../lib/learningEngine/types";

const NOW = new Date("2026-06-01T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
let n = 0;
const ev = (o: Partial<EvidenceItem> = {}): EvidenceItem => {
  n++;
  return { questionId: `q${n}`, questionVersion: 1, familyId: `f${n}`, skillId: "sql", subskillId: `s${n % 4}`, objectiveId: `o${n}`, difficulty: 3, optionCount: 4, correct: true, answeredAt: daysAgo(1), purpose: "skill", ...o };
};
const opts = { careerLevel: "intermediate" as const, now: NOW };
const many = (count: number, o: Partial<EvidenceItem> | ((i: number) => Partial<EvidenceItem>) = {}) =>
  Array.from({ length: count }, (_, i) => ev({ answeredAt: daysAgo(1 + i * 0.01), ...(typeof o === "function" ? o(i) : o) }));

test("no evidence is unassessed", () => {
  const e = estimateMastery([], opts);
  assert.equal(e.confidence, "unassessed");
  assert.equal(e.knowledgeScore, null);
  assert.equal(e.scoreRange, null);
});

test("one correct answer gives no knowledge score and no high confidence", () => {
  const e = estimateMastery([ev()], opts);
  assert.equal(e.confidence, "insufficient");
  assert.equal(e.knowledgeScore, null);
  assert.ok(e.scoreRange);
});

test("20 correct answers on one objective cannot reach moderate", () => {
  const e = estimateMastery(many(20, { objectiveId: "only" }), opts);
  assert.ok(e.confidence === "insufficient" || e.confidence === "low");
  assert.notEqual(e.confidence, "moderate");
});

test("diverse evidence reaches moderate and high", () => {
  const items = many(14, i => ({ difficulty: (1 + (i % 5)) as 1, correct: i % 5 < 3, objectiveId: `o${i % 6}`, subskillId: `s${i % 3}` }));
  const e = estimateMastery(items, { ...opts, taxonomyMapped: true });
  assert.ok(["moderate", "high"].includes(e.confidence), e.confidence);
  assert.ok(e.knowledgeScore !== null);
  assert.ok(e.scoreRange![0] <= e.knowledgeScore! && e.knowledgeScore! <= e.scoreRange![1]);
});

test("easy-only correct answers imply lower ability than hard correct answers", () => {
  const easy = estimateMastery(many(8, { difficulty: 1 }), opts);
  const hard = estimateMastery(many(8, { difficulty: 4 }), opts);
  assert.ok(hard.ability! > easy.ability!);
  assert.ok(hard.knowledgeScore! > easy.knowledgeScore!);
});

test("a repeated identical question adds much less than a new question", () => {
  const base = ev({ difficulty: 4, answeredAt: daysAgo(2) });
  const b = estimateMastery([base], opts).ability!;
  const repeat = estimateMastery([base, { ...base, answeredAt: daysAgo(1) }], opts).ability!;
  const fresh = estimateMastery([base, ev({ difficulty: 4, answeredAt: daysAgo(1) })], opts).ability!;
  assert.ok(fresh - b > 2 * (repeat - b));
});

test("old evidence weighs less than recent evidence", () => {
  const recent = estimateMastery(many(6, { difficulty: 4, answeredAt: daysAgo(1) }), opts);
  const old = estimateMastery(many(6, { difficulty: 4, answeredAt: daysAgo(500) }), opts);
  assert.ok(recent.ability! > old.ability!);
  assert.ok(recent.effectiveEvidence > old.effectiveEvidence);
});

test("legacy score alone is insufficient with no number", () => {
  const e = estimateMastery([], { ...opts, legacyScore: 80 });
  assert.equal(e.confidence, "insufficient");
  assert.equal(e.knowledgeScore, null);
  assert.ok(e.scoreRange);
  assert.equal(e.usesLegacyPrior, true);
});

test("practical score ignores unverified work", () => {
  const p = buildSkillProfile({ ...opts, skillId: "sql", evidence: [], practical: [
    { skillId: "sql", objectiveIds: [], verified: true, score: 80, recordedAt: daysAgo(1) },
    { skillId: "sql", objectiveIds: [], verified: false, score: 10, recordedAt: daysAgo(1) },
  ], curriculumCompletion: 40 });
  assert.equal(p.practicalScore, 80);
  assert.equal(p.curriculumCompletion, 40);
  assert.equal(p.knowledge.confidence, "unassessed");
});

test("retention counts only delayed reviews", () => {
  const items = [
    ev({ questionId: "a", objectiveId: "o", answeredAt: daysAgo(10) }),
    ev({ questionId: "b", objectiveId: "o", answeredAt: daysAgo(9), correct: false }), // < 3 days, ignored
    ev({ questionId: "c", objectiveId: "o", answeredAt: daysAgo(2), correct: true }),
  ];
  const r = estimateRetention(items, [], NOW);
  assert.equal(r.reviewsObserved, 1);
  assert.equal(r.retentionRate, 1);
});

test("spaced repetition advances 1 -> 3 -> 7 and resets on incorrect", () => {
  const item = ev({ objectiveId: "obj" });
  const days = (s: ReviewState) => Math.round((new Date(s.dueAt).getTime() - NOW.getTime()) / 86_400_000);
  let s = scheduleAfterAnswer(null, item, NOW);
  assert.equal(days(s), 1);
  s = scheduleAfterAnswer(s, item, NOW); assert.equal(days(s), 3);
  s = scheduleAfterAnswer(s, item, NOW); assert.equal(days(s), 7);
  const reset = scheduleAfterAnswer(s, { ...item, correct: false }, NOW);
  assert.equal(reset.step, 0);
  assert.equal(days(reset), 1);
  assert.equal(dueReviews([s, reset], new Date(NOW.getTime() + 2 * 86_400_000)).length, 1);
});

test("flags default off and parse values", () => {
  assert.deepEqual(learningFlags({}), { exposure: false, selection: false, mastery: "off", adaptive: false, plan: false, reports: false });
  const f = learningFlags({ LEARNING_V2_MASTERY: "shadow", LEARNING_V2_PLAN: "on", LEARNING_V2_ADAPTIVE: "0", LEARNING_V2_EXPOSURE: "true" });
  assert.equal(f.mastery, "shadow"); assert.equal(f.plan, true); assert.equal(f.adaptive, false); assert.equal(f.exposure, true);
  assert.equal(learningFlags({ LEARNING_V2_MASTERY: "on" }).mastery, "on");
});
