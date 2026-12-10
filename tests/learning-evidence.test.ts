import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAssessment, gradeAssessment, submissionSchema } from "../lib/assessments";
import { persistCloudSubmission } from "../lib/cloudSubmissions";
import { persistVerifiedAssessment } from "../lib/assessmentPersistence";
import { buildEvidence, learningEvidenceClient, loadExposureHistory, recordServedExposures } from "../lib/learningEvidence";
import { reviewKey } from "../lib/learningEngine/repetition";
import type { LocalQuestion } from "../lib/localMl";

process.env.ML_ASSESSMENT_SECRET = "test-only-assessment-secret-32-characters-long";
const saved = Object.fromEntries(["SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_URL", "LEARNING_V2_EXPOSURE"].map(k => [k, process.env[k]]));
const previousFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = previousFetch;
  for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
});
function configure(exposure: boolean) {
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-server-key";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  if (exposure) process.env.LEARNING_V2_EXPOSURE = "1"; else delete process.env.LEARNING_V2_EXPOSURE;
}

const user = "00000000-0000-4000-8000-000000000001";
const sqlSkill = "00000000-0000-4000-8000-000000000003";
const pySkill = "00000000-0000-4000-8000-000000000004";
const questions: LocalQuestion[] = [
  { id: "sql-one", prompt: "Which clause filters rows?", options: ["WHERE", "HAVING", "ORDER BY"], correct_index: 0, explanation: "WHERE filters rows.", option_feedback: ["Yes", "Groups", "Sorts"],
    skill_id: sqlSkill, skill_name: "SQL", difficulty: 2, source_url: "https://www.postgresql.org/docs/", family_id: "fam-sql", version: 3, option_count: 3, objective_id: "sql.filter.where", subskill_id: "sql.filter" },
  { id: "py-one", prompt: "What is len([1, 2])?", options: ["1", "2"], correct_index: 1, explanation: "Two elements.",
    skill_id: pySkill, skill_name: "Python", difficulty: 1, source_url: "https://docs.python.org/3/", family_id: "fam-py", objective_id: null },
  { id: "py-two", prompt: "Legacy item", options: ["a", "b"], correct_index: 0, explanation: "a.",
    skill_id: pySkill, skill_name: "Python", difficulty: 1, source_url: "https://docs.python.org/3/" },
];
const answers = [{ question_id: "sql-one", selected_index: 0 }, { question_id: "py-one", selected_index: 0 }, { question_id: "py-two", selected_index: -1 }];
function graded() {
  const session = createAssessment(user, questions, { purpose: "practice", difficulty: 1 });
  return { session, grade: gradeAssessment(user, { assessment_token: session.assessment_token, answers }, "practice") };
}

test("createAssessment exposes a session id but still hides keys, explanations and feedback", () => {
  const { session, grade } = graded();
  assert.equal(session.session_id, grade.assessmentId);
  for (const q of session.questions) for (const secret of ["correct_index", "explanation", "option_feedback"]) assert.equal(secret in q, false);
});

test("evidence comes from the sealed questions with review ids, verdicts and D9 review keys", () => {
  const { grade } = graded();
  assert.deepEqual(grade.evidence.map(e => e.question_id), grade.review.map(r => r.id));
  assert.deepEqual(grade.evidence.map(e => [e.is_correct, e.selected_index]), grade.review.map(r => [r.is_correct, r.selected_index]));
  assert.deepEqual(grade.evidence.find(e => e.question_id === "sql-one"), {
    question_id: "sql-one", question_version: 3, family_id: "fam-sql", skill_id: sqlSkill, subskill_id: "sql.filter",
    objective_id: "sql.filter.where", difficulty: 2, selected_index: 0, is_correct: true, review_key: "sql.filter.where",
  });
  const byId = Object.fromEntries(grade.evidence.map(e => [e.question_id, e]));
  assert.equal(byId["py-one"].review_key, "fam-py");
  assert.equal(byId["py-two"].review_key, "py-two");
  assert.equal(byId["py-two"].question_version, 1);
  assert.equal(byId["py-two"].family_id, null);
});

test("review_key precedence matches lib/learningEngine/repetition reviewKey and ignores unusable ids", () => {
  const base = questions[1];
  const cases: [Partial<LocalQuestion>, string][] = [
    [{ objective_id: "obj", family_id: "fam" }, "obj"],
    [{ objective_id: null, family_id: "fam" }, "fam"],
    [{ objective_id: "", family_id: "" }, base.id],
    [{ objective_id: "x".repeat(101), family_id: "fam" }, "fam"],
    [{ objective_id: undefined, family_id: undefined }, base.id],
  ];
  for (const [patch, expected] of cases) {
    const [row] = buildEvidence([{ ...base, ...patch }], [{ id: base.id, selected_index: 1, is_correct: true }]);
    assert.equal(row.review_key, expected);
    assert.equal(row.review_key, reviewKey({ objectiveId: row.objective_id, familyId: row.family_id ?? base.id, questionId: base.id }));
  }
});

test("tampered client answers cannot change evidence metadata, skills or verdicts", () => {
  const { session, grade } = graded();
  const tampered = {
    assessment_token: session.assessment_token,
    answers: answers.map(a => ({ ...a, skill_id: "99999999-9999-4999-8999-999999999999", objective_id: "evil", family_id: "evil", is_correct: true, difficulty: 5 })),
    evidence: [{ question_id: "sql-one", is_correct: true, review_key: "evil" }],
  };
  const direct = gradeAssessment(user, tampered as never, "practice");
  const parsed = gradeAssessment(user, submissionSchema.parse(tampered), "practice");
  assert.deepEqual(direct.evidence, grade.evidence);
  assert.deepEqual(parsed.evidence, grade.evidence);
  assert.equal(JSON.stringify(direct.evidence).includes("evil"), false);
});

test("flags off: v1 RPC receives exactly the pre-V2 arguments with no evidence key", async () => {
  configure(false);
  const { grade } = graded();
  const urls: string[] = [];
  globalThis.fetch = async (url, options) => {
    urls.push(String(url));
    const body = JSON.parse(String(options?.body));
    const { evidence, ...withoutEvidence } = grade;
    assert.deepEqual(body, { p_id: grade.assessmentId, p_user_id: user, p_grade: JSON.parse(JSON.stringify(withoutEvidence)), p_answers: { "sql-one": 0, "py-one": 0, "py-two": -1 } });
    assert.equal("evidence" in body.p_grade, false);
    assert.equal("p_evidence" in body, false);
    return new Response(JSON.stringify({ xp_total: 33, review: [] }));
  };
  assert.deepEqual(await persistCloudSubmission(user, grade, answers), { xp_total: 33, review: [] });
  assert.deepEqual(urls, ["https://example.supabase.co/rest/v1/rpc/vf_commit_assessment"]);
});

test("LEARNING_V2_EXPOSURE commits through v2 with server evidence outside p_grade", async () => {
  configure(true);
  const { grade } = graded();
  const urls: string[] = [];
  globalThis.fetch = async (url, options) => {
    urls.push(String(url));
    assert.equal(new Headers(options?.headers).get("authorization"), "Bearer synthetic-server-key");
    const body = JSON.parse(String(options?.body));
    assert.deepEqual(Object.keys(body).sort(), ["p_answers", "p_evidence", "p_grade", "p_id", "p_user_id"]);
    assert.equal("evidence" in body.p_grade, false);
    assert.deepEqual(body.p_evidence, JSON.parse(JSON.stringify(grade.evidence)));
    assert.deepEqual(body.p_evidence.map((e: { question_id: string }) => e.question_id), body.p_grade.review.map((r: { id: string }) => r.id));
    assert.deepEqual(body.p_evidence.map((e: { is_correct: boolean }) => e.is_correct), body.p_grade.review.map((r: { is_correct: boolean }) => r.is_correct));
    return new Response(JSON.stringify({ xp_total: 40, review: body.p_grade.review }));
  };
  const result = await persistVerifiedAssessment<Record<string, unknown>>({} as SupabaseClient, user, grade, answers, async () => ({}));
  assert.deepEqual(urls, ["https://example.supabase.co/rest/v1/rpc/vf_commit_assessment_v2"]);
  assert.equal("evidence" in result, false);
});

for (const [label, status, code] of [["PGRST202", 404, "PGRST202"], ["42883", 404, "42883"]] as const) {
  test(`v2 missing (${label}) falls back to v1 once`, async (t) => {
    configure(true);
    const warn = t.mock.method(console, "warn", () => {});
    const { grade } = graded();
    const urls: string[] = [];
    globalThis.fetch = async (url, options) => {
      urls.push(String(url));
      if (String(url).endsWith("_v2")) return new Response(JSON.stringify({ code, message: "missing" }), { status });
      const body = JSON.parse(String(options?.body));
      assert.equal("p_evidence" in body, false);
      assert.equal("evidence" in body.p_grade, false);
      return new Response(JSON.stringify({ xp_total: 33 }));
    };
    assert.deepEqual(await persistCloudSubmission(user, grade, answers), { xp_total: 33 });
    assert.deepEqual(urls.map(u => u.split("/").pop()), ["vf_commit_assessment_v2", "vf_commit_assessment"]);
    assert.equal(warn.mock.calls[0].arguments[0], "learning_v2_commit_unavailable");
  });
}

test("other v2 failures do not fall back to v1 or partial writes", async (t) => {
  configure(true);
  t.mock.method(console, "error", () => {});
  const { grade } = graded();
  const urls: string[] = [];
  globalThis.fetch = async (url) => { urls.push(String(url)); return new Response(JSON.stringify({ code: "22023", message: "Evidence does not match" }), { status: 400 }); };
  await assert.rejects(persistCloudSubmission(user, grade, answers), /confirm your results/);
  assert.equal(urls.length, 1);
});

test("demo submissions keep the isolated demo ledger even with the exposure flag", async () => {
  configure(true);
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const { grade } = graded();
  globalThis.fetch = async (url) => {
    assert.ok(String(url).endsWith("/guest/ledger"));
    return new Response(JSON.stringify({ status: "completed", result: { xp_total: 1 } }));
  };
  const demo = { __demoToken: "synthetic-demo" } as unknown as SupabaseClient;
  assert.deepEqual(await persistVerifiedAssessment(demo, user, grade, answers, async () => ({})), { xp_total: 1 });
  assert.equal(learningEvidenceClient(demo), null);
});

function historyClient(rows: unknown[] | (() => never), error: { code: string } | null = null) {
  const calls: [string, ...unknown[]][] = [];
  const builder: Record<string, unknown> = {};
  for (const name of ["select", "eq", "gte", "order", "limit"]) builder[name] = (...args: unknown[]) => { calls.push([name, ...args]); return builder; };
  builder.then = (resolve: (v: unknown) => unknown) => { if (typeof rows === "function") rows(); return Promise.resolve({ data: error ? null : rows, error }).then(resolve); };
  return { calls, client: { from: (table: string) => { calls.push(["from", table]); return builder; } } as unknown as SupabaseClient };
}
const now = new Date("2026-12-10T12:00:00.000Z");
const ago = (days: number, ms = 0) => new Date(now.getTime() - days * 86_400_000 + ms).toISOString();

test("exposure history reads only the learner's 90-day window and partitions at 7 days", async () => {
  const { client, calls } = historyClient([
    { question_id: "a", family_id: "fa", served_at: ago(0.1) },
    { question_id: "edge", family_id: null, served_at: ago(7) },
    { question_id: "old", family_id: "fo", served_at: ago(7, -1) },
    { question_id: "a", family_id: "fa", served_at: ago(20) },
    { question_id: "b", family_id: "fb", served_at: ago(40) },
    { question_id: "b", family_id: "fb", served_at: ago(41) },
  ]);
  const history = await loadExposureHistory(client, user, now);
  assert.deepEqual(history, { recent_question_ids: ["a", "edge"], seen_question_ids: ["old", "b"], seen_family_ids: ["fa", "fo", "fb"] });
  assert.deepEqual(calls, [
    ["from", "question_exposures"], ["select", "question_id, family_id, served_at"], ["eq", "user_id", user],
    ["gte", "served_at", ago(90)], ["order", "served_at", { ascending: false }], ["limit", 3000],
  ]);
});

test("exposure history is capped to the ML contract limits", async () => {
  const rows = [
    ...Array.from({ length: 2500 }, (_, i) => ({ question_id: `r${i}`, family_id: `f${i}`, served_at: ago(1) })),
    ...Array.from({ length: 6000 }, (_, i) => ({ question_id: `s${i}`, family_id: `g${i}`, served_at: ago(30) })),
    { question_id: "x".repeat(101), family_id: "y".repeat(101), served_at: ago(30) },
  ];
  const history = await loadExposureHistory(historyClient(rows).client, user, now);
  assert.equal(history.recent_question_ids.length, 2000);
  assert.equal(history.seen_question_ids.length, 5000);
  assert.equal(history.seen_family_ids.length, 5000);
  assert.ok([...history.seen_question_ids, ...history.seen_family_ids].every(id => id.length <= 100));
});

test("exposure history failures never block an assessment", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const empty = { recent_question_ids: [], seen_question_ids: [], seen_family_ids: [] };
  assert.deepEqual(await loadExposureHistory(historyClient([], { code: "42P01" }).client, user, now), empty);
  assert.deepEqual(await loadExposureHistory(historyClient(() => { throw new Error("network secret details"); }).client, user, now), empty);
  assert.deepEqual(await loadExposureHistory(null, user, now), empty);
  assert.deepEqual(await loadExposureHistory({ __demoToken: "d" } as unknown as SupabaseClient, user, now), empty);
  assert.deepEqual(warn.mock.calls.map(c => c.arguments), [["learning_v2_exposure_history_unavailable", { code: "42P01" }], ["learning_v2_exposure_history_unavailable", { code: "exception" }]]);
});

test("served exposures upsert one taxonomy-only row per question and swallow failures", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const writes: unknown[][] = [];
  const ok = { from: (table: string) => ({ upsert: async (...args: unknown[]) => { writes.push([table, ...args]); return { error: null }; } }) } as unknown as SupabaseClient;
  const sessionId = "22222222-2222-4222-8222-222222222222";
  const withAuthoring = [{ ...questions[0], authoring_objective_id: "git-01" } as LocalQuestion, questions[2]];
  await recordServedExposures(ok, user, sessionId, "practice", withAuthoring);
  assert.equal(writes.length, 1);
  const [table, rows, options] = writes[0] as [string, Record<string, unknown>[], unknown];
  assert.equal(table, "question_exposures");
  assert.deepEqual(options, { onConflict: "user_id,session_id,question_id", ignoreDuplicates: true });
  assert.deepEqual(rows[0], { user_id: user, session_id: sessionId, purpose: "practice", question_id: "sql-one", question_version: 3, family_id: "fam-sql", skill_id: sqlSkill, subskill_id: "sql.filter", objective_id: "sql.filter.where", difficulty: 2 });
  assert.deepEqual(rows[1], { user_id: user, session_id: sessionId, purpose: "practice", question_id: "py-two", question_version: 1, family_id: null, skill_id: pySkill, subskill_id: null, objective_id: null, difficulty: 1 });
  assert.equal(JSON.stringify(rows).includes("git-01"), false);

  const failing = { from: () => ({ upsert: async () => ({ error: { code: "42501" } }) }) } as unknown as SupabaseClient;
  const throwing = { from: () => { throw new Error("boom"); } } as unknown as SupabaseClient;
  await assert.doesNotReject(recordServedExposures(failing, user, sessionId, "daily", questions));
  await assert.doesNotReject(recordServedExposures(throwing, user, sessionId, "daily", questions));
  await assert.doesNotReject(recordServedExposures(null, user, sessionId, "daily", questions));
  let demoWrites = 0;
  const demo = { __demoToken: "d", from: () => { demoWrites++; return { upsert: async () => ({ error: null }) }; } } as unknown as SupabaseClient;
  await recordServedExposures(demo, user, sessionId, "daily", questions);
  assert.equal(demoWrites, 0);
  assert.deepEqual(warn.mock.calls.map(c => c.arguments), [["learning_v2_exposure_write_failed", { code: "42501" }], ["learning_v2_exposure_write_failed", { code: "exception" }]]);
});
