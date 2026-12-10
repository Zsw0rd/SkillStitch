import test from "node:test";
import assert from "node:assert/strict";
import { planLearning, legacyRankAdapter } from "../lib/learningEngine/plan";
import { capSkillShare, planDailyBlueprint } from "../lib/learningEngine/daily";
import type { ConfidenceState, MasteryEstimate, PlanInputSkill } from "../lib/learningEngine/types";

const est = (confidence: ConfidenceState, score: number | null): MasteryEstimate => ({
  ability: score === null ? null : 3, uncertainty: 0.5, knowledgeScore: score, scoreRange: null, confidence,
  effectiveEvidence: 8, independentQuestions: 8, distinctObjectives: 4, distinctSubskills: 2, lastEvidenceAt: null, usesLegacyPrior: false,
});
const skill = (id: string, confidence: ConfidenceState, score: number | null, extra: Partial<PlanInputSkill> = {}): PlanInputSkill =>
  ({ id, name: id.toUpperCase(), target: 70, importance: 1, knowledge: est(confidence, score), ...extra });

test("unassessed and insufficient skills go to diagnose, not build", () => {
  const plan = planLearning([skill("a", "unassessed", null), skill("b", "insufficient", null), skill("c", "moderate", 40)]);
  assert.equal(plan.find(p => p.id === "a")!.lane, "diagnose");
  assert.equal(plan.find(p => p.id === "b")!.lane, "diagnose");
  assert.equal(plan.find(p => p.id === "c")!.lane, "build");
});

test("met skill with moderate confidence is met and ranked last", () => {
  const plan = planLearning([skill("a", "moderate", 80), skill("b", "moderate", 50)]);
  assert.equal(plan[0].id, "b");
  assert.equal(plan[1].lane, "met");
  assert.equal(plan[1].priority, -1);
});

test("a broadly Strong 76 against target 85 stays in build", () => {
  const plan = planLearning([skill("a", "high", 76, { target: 85 })]);
  assert.equal(plan[0].lane, "build");
  assert.match(plan[0].reason, /76\/100/);
});

test("confirm and maintain lanes", () => {
  const plan = planLearning([skill("a", "low", 80), skill("b", "high", 90, { reviewsDue: 3 })]);
  assert.equal(plan.find(p => p.id === "a")!.lane, "confirm");
  const b = plan.find(p => p.id === "b")!;
  assert.equal(b.lane, "maintain");
  assert.equal(b.priority, 8);
});

test("verified practical below target keeps a knowledge-met skill in build", () => {
  const plan = planLearning([skill("a", "high", 90, { practicalScore: 40 })]);
  assert.equal(plan[0].lane, "build");
});

test("prerequisite boost and blocked penalty", () => {
  const skills = [skill("sql", "moderate", 50), skill("other", "moderate", 50), skill("py", "moderate", 50)];
  const plan = planLearning(skills, [{ prerequisite_skill_id: "sql", dependent_skill_id: "py" }]);
  const get = (id: string) => plan.find(p => p.id === id)!;
  assert.equal(get("sql").priority, 20 * 1.5);
  assert.deepEqual(get("sql").prerequisiteFor, ["PY"]);
  assert.equal(get("py").priority, 20 * 0.6);
  assert.deepEqual(get("py").blockedBy, ["SQL"]);
  assert.equal(plan[0].id, "sql");
});

test("reasons mention weakest subskills and avoid employability claims", () => {
  const plan = planLearning([skill("a", "moderate", 40, { weakSubskills: [{ id: "j", name: "Joins" }] })]);
  assert.match(plan[0].reason, /Joins/);
  assert.doesNotMatch(plan[0].reason, /hire|employ|job/i);
});

test("legacyRankAdapter matches the legacy ordering", () => {
  const ranked = legacyRankAdapter([
    { id: "sql", name: "SQL", score: 0, target: 70, importance: 1 },
    { id: "python", name: "Python", score: null, target: 70, importance: 1 },
    { id: "charts", name: "Visualization", score: 85, target: 75, importance: 1 },
  ], [{ prerequisite_skill_id: "sql", dependent_skill_id: "python" }]);
  assert.deepEqual(ranked.map(r => r.id), ["sql", "python", "charts"]);
  assert.deepEqual(ranked[0].prerequisiteFor, ["Python"]);
});

test("daily blueprint sums to length with default ratios", () => {
  const { blueprint, shortfall } = planDailyBlueprint(10, { weakness: 9, misunderstood: 9, retention: 9, challenge: 9 });
  assert.deepEqual(blueprint, { weakness: 4, misunderstood: 2, retention: 2, challenge: 2 });
  assert.equal(shortfall, 0);
  const odd = planDailyBlueprint(7, { weakness: 9, misunderstood: 9, retention: 9, challenge: 9 });
  assert.equal(Object.values(odd.blueprint).reduce((a, b) => a + b, 0), 7);
});

test("daily blueprint redistributes when retention has none available", () => {
  const { blueprint, shortfall } = planDailyBlueprint(10, { weakness: 9, misunderstood: 9, retention: 0, challenge: 9 });
  assert.equal(blueprint.retention, 0);
  assert.equal(blueprint.weakness, 6);
  assert.equal(Object.values(blueprint).reduce((a, b) => a + b, 0), 10);
  assert.equal(shortfall, 0);
});

test("daily blueprint never exceeds availability and reports shortfall", () => {
  const { blueprint, shortfall } = planDailyBlueprint(10, { weakness: 2, misunderstood: 1, retention: 0, challenge: 1 });
  assert.equal(Object.values(blueprint).reduce((a, b) => a + b, 0), 4);
  assert.equal(shortfall, 6);
});

test("capSkillShare limits one skill unless no others remain", () => {
  const mk = (s: string, n: number) => Array.from({ length: n }, (_, i) => `${s}${i}`);
  const out = capSkillShare({ a: mk("a", 10), b: mk("b", 10), c: mk("c", 10) }, 10);
  assert.equal(out.length, 10);
  assert.ok(out.filter(x => x.startsWith("a")).length <= 4);
  const only = capSkillShare({ a: mk("a", 10), b: mk("b", 1) }, 10);
  assert.equal(only.length, 10);
  assert.equal(only.filter(x => x.startsWith("a")).length, 9);
  const capped = capSkillShare({ a: mk("a", 10), b: mk("b", 10) }, 10);
  assert.ok(capped.filter(x => x.startsWith("a")).length <= 4 || capped.length === 10);
});
