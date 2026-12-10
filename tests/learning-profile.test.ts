import test from "node:test";
import assert from "node:assert/strict";
import { exposureToEvidence, loadLearningProfile, buildLearningProfile, subskillNames, taxonomyIndex, type ExposureRow, type ProfileClient, type ProfileContext } from "../lib/learningProfile";
import { reportBodySchema, profileGate } from "../lib/questionReports";
import { learningFlags } from "../lib/learningEngine/flags";

const NOW = new Date("2026-12-10T12:00:00Z");
const SKILL = "11111111-1111-4111-8111-111111111111";
const context: ProfileContext = { level: "foundation", skills: [{ id: SKILL, name: "Git & Version Control", score: null, target: 70, importance: 1 }] };
const days = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const git = taxonomyIndex.topics.git.subskills;

const row = (i: number, o: Partial<ExposureRow> = {}): ExposureRow => ({
  question_id: `q${i}`, question_version: 1, family_id: `f${i}`, skill_id: SKILL,
  subskill_id: git[i % 4].id, objective_id: git[i % 4].objectives[0].id + `-${i}`, difficulty: 2,
  purpose: "practice", answered_at: days(1 + i * 0.01), is_correct: true, ...o,
});

function fakeClient(tables: Record<string, { data?: unknown[]; error?: unknown }>): ProfileClient {
  return {
    from(table: string) {
      const result = tables[table] ?? { data: [] };
      const q: any = { then: (res: any, rej: any) => Promise.resolve({ data: result.data ?? null, error: result.error ?? null }).then(res, rej) };
      for (const m of ["select", "eq", "not", "order", "limit"]) q[m] = () => q;
      return q;
    },
  } as ProfileClient;
}

test("row converts to evidence with unknown option count stored as 4", () => {
  const e = exposureToEvidence(row(1, { family_id: null, difficulty: 3 }))!;
  assert.equal(e.optionCount, 4);
  assert.equal(e.familyId, "q1");
  assert.equal(e.difficulty, 3);
  assert.equal(e.skillId, SKILL);
});

test("unanswered or malformed rows are dropped", () => {
  assert.equal(exposureToEvidence(row(1, { answered_at: null })), null);
  assert.equal(exposureToEvidence(row(1, { is_correct: null })), null);
  assert.equal(exposureToEvidence(row(1, { difficulty: null })), null);
  assert.equal(exposureToEvidence(row(1, { skill_id: null })), null);
});

test("unassessed vs insufficient vs scored", () => {
  const none = buildLearningProfile(context, [], [], NOW).skills[0];
  assert.equal(none.knowledge.confidence, "unassessed");
  assert.equal(none.knowledge.knowledgeScore, null);

  const few = buildLearningProfile(context, [row(1), row(2)], [], NOW).skills[0];
  assert.equal(few.knowledge.confidence, "insufficient");
  assert.equal(few.knowledge.knowledgeScore, null);

  const legacyOnly = buildLearningProfile({ ...context, skills: [{ ...context.skills[0], score: 60 }] }, [], [], NOW).skills[0];
  assert.equal(legacyOnly.knowledge.confidence, "insufficient");
  assert.equal(legacyOnly.knowledge.usesLegacyPrior, true);
  assert.equal(legacyOnly.legacyScore, 60);

  const many = buildLearningProfile(context, Array.from({ length: 14 }, (_, i) => row(i)), [], NOW).skills[0];
  assert.notEqual(many.knowledge.confidence, "insufficient");
  assert.equal(typeof many.knowledge.knowledgeScore, "number");
  assert.ok(many.plan);
});

test("subskill names resolve from the taxonomy index", () => {
  const profile = buildLearningProfile(context, Array.from({ length: 8 }, (_, i) => row(i)), [], NOW).skills[0];
  assert.ok(profile.subskills.length > 0);
  for (const s of profile.subskills) assert.equal(s.name, git.find(g => g.id === s.id)!.name);
  assert.equal(subskillNames("git").get("git.basics"), git[0].name);
  assert.equal(subskillNames("nope").size, 0);
  assert.doesNotThrow(() => JSON.stringify(profile));
});

test("loadLearningProfile reads through the client and returns available", async () => {
  const client = fakeClient({ question_exposures: { data: [row(1), row(2)] }, user_review_schedule: { data: [] } });
  const result = await loadLearningProfile(client, "user", context, NOW);
  assert.equal(result.available, true);
});

test("missing V2 tables or thrown errors give available:false", async () => {
  const missing = fakeClient({ question_exposures: { error: { code: "42P01" } } });
  assert.deepEqual(await loadLearningProfile(missing, "u", context, NOW), { available: false });
  const sched = fakeClient({ user_review_schedule: { error: { code: "42P01" } } });
  assert.deepEqual(await loadLearningProfile(sched, "u", context, NOW), { available: false });
  const boom = { from() { throw new Error("x"); } } as unknown as ProfileClient;
  assert.deepEqual(await loadLearningProfile(boom, "u", context, NOW), { available: false });
});

test("report body validation", () => {
  const ok = reportBodySchema.parse({ question_id: "q1", reason: "unclear", details: "  hello  " });
  assert.equal(ok.question_version, 1);
  assert.equal(ok.details, "hello");
  assert.equal(reportBodySchema.parse({ question_id: "q1", reason: "unclear", details: "   " }).details, undefined);
  for (const bad of [
    {}, { question_id: "", reason: "unclear" }, { question_id: "x".repeat(101), reason: "unclear" },
    { question_id: "q", reason: "spam" }, { question_id: "q", reason: "unclear", question_version: 0 },
    { question_id: "q", reason: "unclear", question_version: 1.5 }, { question_id: "q", reason: "unclear", session_id: "nope" },
    { question_id: "q", reason: "unclear", details: "x".repeat(1001) },
  ]) assert.equal(reportBodySchema.safeParse(bad).success, false, JSON.stringify(bad).slice(0, 60));
  assert.equal(reportBodySchema.safeParse({ question_id: "q", reason: "repetitive", session_id: SKILL, question_version: 3 }).success, true);
});

test("flag gating", () => {
  assert.deepEqual(profileGate("off"), { allowed: false });
  assert.deepEqual(profileGate("shadow"), { allowed: true, mode: "shadow" });
  assert.deepEqual(profileGate("on"), { allowed: true, mode: "on" });
  assert.equal(profileGate(learningFlags({}).mastery).allowed, false);
  assert.equal(learningFlags({ LEARNING_V2_REPORTS: "1" }).reports, true);
  assert.equal(learningFlags({}).reports, false);
});
