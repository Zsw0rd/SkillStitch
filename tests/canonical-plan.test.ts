import test from "node:test";
import assert from "node:assert/strict";
import { buildRoadmapRows, rankLearningSkills } from "../lib/learningPlan";
import { planCategory, priorityScore } from "../lib/gapLogic";

const skills = [
  { id: "sql", name: "SQL", score: 76, target: 85, importance: 1 },
  { id: "py", name: "Python", score: null, target: 70, importance: 1 },
  { id: "viz", name: "Viz", score: 90, target: 70, importance: 1 },
  { id: "stats", name: "Stats", score: 30, target: 70, importance: 0.8 },
];
const deps = [{ prerequisite_skill_id: "stats", dependent_skill_id: "py" }];

test("route row builder and rankLearningSkills agree on order", () => {
  const ranked = rankLearningSkills(skills, deps).map(s => s.id);
  const rows = buildRoadmapRows("u", "r", skills, deps, [], new Map());
  const byPriority = [...rows].sort((a, b) => b.priority - a.priority || skills.find(s => s.id === a.skill_id)!.name.localeCompare(skills.find(s => s.id === b.skill_id)!.name)).map(r => r.skill_id);
  assert.deepEqual(byPriority, ranked);
});

test("unassessed is not weak or missing", () => {
  const rows = buildRoadmapRows("u", "r", skills, deps, [], new Map());
  assert.equal(rows.find(r => r.skill_id === "py")!.category, "Unassessed");
  assert.equal(rows.find(r => r.skill_id === "stats")!.category, "Weak");
  assert.equal(planCategory(null), "Unassessed");
  assert.equal(planCategory(0), "Missing");
  assert.ok(rows.find(r => r.skill_id === "py")!.priority > 0);
});

test("met-target skill is not prioritised; 76 vs 85 is", () => {
  const rows = buildRoadmapRows("u", "r", skills, deps, [], new Map());
  assert.ok(rows.find(r => r.skill_id === "viz")!.priority <= 0);
  assert.ok(rows.find(r => r.skill_id === "sql")!.priority > 0);
  assert.equal(rankLearningSkills(skills, deps).at(-1)!.id, "viz");
  assert.ok(priorityScore({ score: 76, roleWeight: 1, target: 85 }) > 0);
});

test("statuses and progress are preserved", () => {
  const rows = buildRoadmapRows("u", "r", skills, deps, [{ skill_id: "sql", completed: true, url: null }], new Map([["sql", "doing"]]));
  assert.equal(rows.find(r => r.skill_id === "sql")!.status, "doing");
  assert.equal(rows.find(r => r.skill_id === "py")!.status, "todo");
});
