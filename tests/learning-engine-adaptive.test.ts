import test from "node:test";
import assert from "node:assert/strict";
import { nextAdaptiveQuestion, posteriorFromSteps } from "../lib/learningEngine/adaptive";
import type { AdaptiveStep, CandidateQuestion, DifficultyLevel } from "../lib/learningEngine/types";

function makePool(levels: DifficultyLevel[] = [1, 2, 3, 4, 5], subs = ["a", "b", "c", "d"], perLevel = 3): CandidateQuestion[] {
  const pool: CandidateQuestion[] = [];
  for (const s of subs) for (const d of levels) for (let i = 0; i < perLevel; i++)
    pool.push({ id: `${s}-${d}-${i}`, version: 1, familyId: `${s}-${d}-${i}`, skillId: "sql", subskillId: s, objectiveId: `${s}-obj`, difficulty: d, optionCount: 4 });
  return pool;
}

function run(pool: CandidateQuestion[], answer: (q: CandidateQuestion) => boolean, mean = 2.5, maxLoops = 40) {
  const steps: AdaptiveStep[] = [];
  const served = new Set<string>();
  const targets: number[] = [];
  const fallbacks: (string | null)[] = [];
  for (let i = 0; i < maxLoops; i++) {
    const d = nextAdaptiveQuestion({ prior: { mean, sd: 1.25 }, steps, pool, servedIds: served });
    if (d.done) return { steps, served, targets, fallbacks, end: d };
    assert.ok(!served.has(d.question.id), "question served twice");
    served.add(d.question.id);
    targets.push(d.targetDifficulty); fallbacks.push(d.fallback);
    steps.push({ questionId: d.question.id, difficulty: d.question.difficulty, subskillId: d.question.subskillId, objectiveId: d.question.objectiveId, correct: answer(d.question) });
  }
  throw new Error("did not terminate");
}

test("learner who keeps failing gets easier questions, never jumping more than one level", () => {
  const r = run(makePool(), () => false);
  const diffs = r.steps.map(s => s.difficulty);
  assert.equal(diffs[0], 3);
  assert.ok(diffs[diffs.length - 1] <= 2, diffs.join());
  diffs.forEach((d, i) => { if (i) assert.ok(Math.abs(d - diffs[i - 1]) <= 1); });
  assert.ok(Math.min(...diffs) <= 2);
});

test("strong learner progresses to levels 4-5 when the pool allows", () => {
  const r = run(makePool(), () => true);
  const diffs = r.steps.map(s => s.difficulty);
  assert.ok(Math.max(...diffs) >= 4, diffs.join());
  diffs.forEach((d, i) => { if (i) assert.ok(Math.abs(d - diffs[i - 1]) <= 1); });
});

test("missing level 5 yields a fallback explanation, not a mislabel", () => {
  const pool = makePool([1, 2, 3, 4]);
  const r = run(pool, () => true, 4.5);
  assert.equal(r.steps[0].difficulty, 4);
  const idx = r.targets.findIndex(t => t === 5);
  assert.ok(idx >= 0, "target 5 was requested");
  assert.match(r.fallbacks[idx]!, /level 5/);
  assert.equal(r.steps[idx].difficulty, 4);
  assert.ok(r.steps.every(s => pool.find(q => q.id === s.questionId)!.difficulty === s.difficulty));
});

test("nearest difficulty prefers lower on ties", () => {
  const pool = makePool([2, 4], ["a"], 1);
  const d = nextAdaptiveQuestion({ prior: { mean: 3, sd: 1.25 }, steps: [], pool, servedIds: new Set() });
  assert.ok(!d.done);
  if (!d.done) { assert.equal(d.question.difficulty, 2); assert.ok(d.fallback); }
});

test("least-covered subskill is chosen next", () => {
  const pool = makePool();
  const steps: AdaptiveStep[] = [{ questionId: "a-3-0", difficulty: 3, subskillId: "a", objectiveId: "a-obj", correct: true }];
  const d = nextAdaptiveQuestion({ prior: { mean: 2.5, sd: 1.25 }, steps, pool, servedIds: new Set(["a-3-0"]) });
  assert.ok(!d.done);
  if (!d.done) assert.equal(d.subskillId, "b");
});

test("pool exhaustion ends with pool_exhausted and flags limited coverage", () => {
  const pool = makePool([3], ["a", "b"], 2); // 4 questions, 2 subskills (< minCoverage 4 but available is 2)
  const r = run(pool, () => true);
  assert.equal(r.steps.length, 4);
  assert.ok(r.end.done && r.end.reason === "pool_exhausted");
  const sparse = makePool([3], ["a"], 2);
  const s = run(sparse, () => true);
  assert.ok(s.end.done && s.end.reason === "pool_exhausted");
});

test("limitedCoverage true when coverage rule unmet at exhaustion", () => {
  const pool = makePool([3], ["a", "b", "c", "d"], 1).slice(0, 2).concat(makePool([3], ["c", "d"], 1).map(q => ({ ...q, id: "x" + q.id })));
  // 4 distinct subskills available; serve only a and b then exhaust by marking others served
  const served = new Set(pool.filter(q => q.id.startsWith("x")).map(q => q.id));
  const steps: AdaptiveStep[] = [{ questionId: "a-3-0", difficulty: 3, subskillId: "a", objectiveId: "a-obj", correct: true }, { questionId: "b-3-0", difficulty: 3, subskillId: "b", objectiveId: "b-obj", correct: true }];
  const d = nextAdaptiveQuestion({ prior: { mean: 2.5, sd: 1.25 }, steps, pool, servedIds: served });
  assert.ok(d.done && d.reason === "pool_exhausted" && d.limitedCoverage);
});

test("stops at max_items and on precision", () => {
  const cfg = { minItems: 2, maxItems: 3, targetUncertainty: 0.01, minCoverage: 1, maxStep: 1 };
  const pool = makePool();
  const steps: AdaptiveStep[] = ["a-3-0", "b-3-0", "c-3-0"].map(id => ({ questionId: id, difficulty: 3, subskillId: id[0], objectiveId: `${id[0]}-obj`, correct: true }));
  const d = nextAdaptiveQuestion({ prior: { mean: 2.5, sd: 1.25 }, steps, pool, servedIds: new Set(), config: cfg });
  assert.ok(d.done && d.reason === "max_items");
  const easy = nextAdaptiveQuestion({ prior: { mean: 2.5, sd: 1.25 }, steps, pool, servedIds: new Set(), config: { ...cfg, targetUncertainty: 5 } });
  assert.ok(easy.done && easy.reason === "precision_reached");
});

test("posterior narrows with evidence", () => {
  const steps: AdaptiveStep[] = Array.from({ length: 8 }, (_, i) => ({ questionId: `q${i}`, difficulty: 3, subskillId: null, objectiveId: null, correct: i % 2 === 0 }));
  const p = posteriorFromSteps({ mean: 2.5, sd: 1.25 }, steps, 4);
  assert.ok(p.sd < 1.25);
});
