import test from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ADAPTIVE_SESSION_TTL_MS, AdaptiveCommitDenied, AdaptiveSessionError, adaptiveAnswerRequestSchema, adaptiveEnabled, adaptiveErrorBody,
  answerAdaptiveSession, finalizeAdaptiveSession,
  buildAdaptiveGrade, loadAdaptivePrior, publicQuestion, restoreAdaptiveSession, seededShuffle, startAdaptiveSession,
  type AdaptiveDeps, type AdaptiveSessionState, type CommitFn,
} from "../lib/adaptiveSession";
import { DEFAULT_ADAPTIVE_CONFIG, PRIOR_MEAN, PRIOR_SD } from "../lib/learningEngine/config";
import { persistCloudSubmission, type CommitGrade } from "../lib/cloudSubmissions";
import type { LocalQuestion } from "../lib/localMl";

const USER = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const SKILL = "00000000-0000-4000-8000-0000000000aa";
const SESSION = "00000000-0000-4000-8000-00000000c0de";
const CONTEXT = "a".repeat(64);
const SECRET_FIELDS = ["correct_index", "explanation", "option_feedback", "authoring_objective_id", "selected_feedback"];

function makePool(levels = [1, 2, 3, 4, 5], subskills = ["sql.a", "sql.b", "sql.c", "sql.d"], per = 3): LocalQuestion[] {
  const pool: LocalQuestion[] = [];
  for (const sub of subskills) for (const d of levels) for (let i = 0; i < per; i++) pool.push({
    id: `${sub}-${d}-${i}`, prompt: `Question ${sub} ${d} ${i}?`, options: ["w", "x", "y", "z"], correct_index: (d + i) % 4,
    explanation: `Because ${sub}-${d}-${i}.`, option_feedback: ["fa", "fb", "fc", "fd"], skill_id: SKILL, skill_name: "SQL",
    difficulty: d, source_url: "https://www.postgresql.org/docs/", family_id: `fam-${sub}-${d}-${i}`, version: 1, option_count: 4,
    objective_id: `${sub}.obj${i}`, subskill_id: sub,
  });
  return pool;
}

type Row = { id: string; user_id: string; skill_id: string | null; purpose: string; state: unknown; step: number; status: string; expires_at: string; created_at: string };

/** In-memory service-role client: emulates vf_advance_assessment_session CAS, exposures upsert and the ledger. */
class FakeDb {
  sessions = new Map<string, Row>();
  exposures: Record<string, unknown>[] = [];
  ledger = new Map<string, { user_id: string; status: string; result: unknown }>();
  priorRows: Record<string, unknown>[] = [];
  clock = new Date("2026-12-10T10:00:00Z");
  advances = 0;

  from(table: string) { return new FakeQuery(this, table); }
  async rpc(name: string, args: { p_id: string; p_user_id: string; p_expected_step: number; p_state: unknown }) {
    await Promise.resolve();
    if (name !== "vf_advance_assessment_session") return { data: null, error: { code: "PGRST202" } };
    const row = this.sessions.get(args.p_id);
    if (row && row.user_id === args.p_user_id && row.step === args.p_expected_step && row.status === "active" && Date.parse(row.expires_at) > this.clock.getTime()) {
      row.state = structuredClone(args.p_state); row.step += 1; this.advances++;
      return { data: true, error: null };
    }
    return { data: false, error: null };
  }
  client() { return this as unknown as SupabaseClient; }
}

class FakeQuery implements PromiseLike<{ data: unknown; error: unknown }> {
  private filters: [string, unknown][] = [];
  private op: "select" | "insert" | "update" | "upsert" = "select";
  private payload: any;
  constructor(private db: FakeDb, private table: string) {}
  select() { return this; }
  insert(row: unknown) { this.op = "insert"; this.payload = row; return this; }
  update(values: unknown) { this.op = "update"; this.payload = values; return this; }
  upsert(rows: unknown) { this.op = "upsert"; this.payload = rows; return this; }
  eq(column: string, value: unknown) { this.filters.push([column, value]); return this; }
  not() { return this; }
  order() { return this; }
  limit() { return this; }
  gte() { return this; }
  abortSignal() { return this; }
  maybeSingle() { return this.run(true); }
  then<A, B>(ok?: ((v: { data: unknown; error: unknown }) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return this.run(false).then(ok, bad);
  }
  private matches(row: Record<string, unknown>) { return this.filters.every(([k, v]) => row[k] === v); }
  private async run(single: boolean): Promise<{ data: unknown; error: unknown }> {
    await Promise.resolve();
    const db = this.db;
    if (this.table === "assessment_sessions") {
      if (this.op === "insert") {
        const row = structuredClone(this.payload) as Row;
        if (db.sessions.has(row.id)) return { data: null, error: { code: "23505" } };
        db.sessions.set(row.id, { ...row, created_at: db.clock.toISOString() });
        return { data: null, error: null };
      }
      const rows = [...db.sessions.values()].filter(r => this.matches(r as unknown as Record<string, unknown>));
      if (this.op === "update") { for (const r of rows) Object.assign(r, this.payload); return { data: null, error: null }; }
      return { data: single ? (rows[0] ? structuredClone(rows[0]) : null) : structuredClone(rows), error: null };
    }
    if (this.table === "question_exposures") {
      if (this.op === "upsert") { db.exposures.push(...structuredClone(this.payload)); return { data: null, error: null }; }
      return { data: db.priorRows.filter(r => this.matches(r)), error: null };
    }
    if (this.table === "vf_submission_ledger") {
      const id = this.filters.find(([k]) => k === "id")?.[1] as string;
      const row = db.ledger.get(id);
      return { data: row && this.matches({ id, ...row }) ? structuredClone({ ...row }) : null, error: null };
    }
    throw new Error(`unexpected table ${this.table}`);
  }
}

/** Emulates vf_commit_assessment_v2 + v1 validation: ledger replay, purpose skill, one skill, totals, score formula. */
function fakeCommit(db: FakeDb, opts: { failFirst?: boolean } = {}) {
  const calls: CommitGrade[] = [];
  let failures = opts.failFirst ? 1 : 0;
  let fresh = 0;
  const commit: CommitFn = async (userId, grade, answers) => {
    await Promise.resolve();
    calls.push(structuredClone(grade));
    if (failures > 0) { failures--; throw new AdaptiveSessionError("Could not confirm your results. Please retry this submission.", 503, "unavailable"); }
    const prior = db.ledger.get(grade.assessmentId);
    if (prior) { assert.equal(prior.user_id, userId); return structuredClone(prior.result) as Record<string, unknown>; }
    assertV1Invariants(grade, answers);
    fresh++;
    const result = { score: grade.score, correct: grade.correct, total: grade.total, passed: grade.score >= 65, skillScores: [{ skill_id: SKILL, score: 55 }], legacyScoreUnchanged: true, review: grade.review };
    db.ledger.set(grade.assessmentId, { user_id: userId, status: "completed", result });
    const row = db.sessions.get(grade.assessmentId);
    if (row && row.user_id === userId && row.status === "active") row.status = "completed";
    return structuredClone(result);
  };
  return { commit, calls, freshCommits: () => fresh };
}

function assertV1Invariants(grade: CommitGrade, answers: { question_id: string; selected_index: number }[]) {
  assert.equal(grade.metadata.purpose, "skill");
  assert.equal((grade.metadata as { mode?: string }).mode, "adaptive", "D17: v2 keeps the legacy score");
  assert.ok(Number.isInteger(grade.metadata.difficulty) && grade.metadata.difficulty >= 1 && grade.metadata.difficulty <= 5);
  assert.equal(grade.metadata.skillId, SKILL);
  assert.ok(grade.total >= 1 && grade.total <= 20, "total within v1 cap");
  assert.ok(grade.correct >= 0 && grade.correct <= grade.total);
  assert.equal(grade.score, Math.round(grade.correct / grade.total * 100));
  assert.equal(grade.skills.length, 1);
  const [skill] = grade.skills;
  assert.equal(skill.skill_id, grade.metadata.skillId);
  assert.equal(skill.total, grade.total);
  assert.equal(skill.correct, grade.correct);
  assert.equal(skill.score, Math.round(skill.correct / skill.total * 100));
  assert.equal(grade.review.length, grade.total);
  assert.equal(new Set(grade.review.map(r => r.id)).size, grade.total);
  assert.equal(grade.review.filter(r => r.is_correct).length, grade.correct);
  assert.deepEqual(grade.evidence?.map(e => e.question_id), grade.review.map(r => r.id));
  assert.deepEqual(grade.evidence?.map(e => [e.is_correct, e.selected_index]), grade.review.map(r => [r.is_correct, r.selected_index]));
  assert.deepEqual(answers.map(a => a.question_id), grade.review.map(r => r.id));
}

function setup(opts: { pool?: LocalQuestion[]; prior?: { mean: number; sd: number }; config?: typeof DEFAULT_ADAPTIVE_CONFIG; failFirst?: boolean; maxLevel?: number } = {}) {
  const db = new FakeDb();
  const committer = fakeCommit(db, opts);
  const deps: AdaptiveDeps = { db: db.client(), commit: committer.commit, recordExposure: true, now: () => db.clock };
  const start = () => startAdaptiveSession(deps, {
    userId: USER, sessionId: SESSION, skill: { id: SKILL, name: "SQL" }, careerLevel: "intermediate", contextKey: CONTEXT,
    prior: opts.prior ?? { mean: PRIOR_MEAN.intermediate, sd: PRIOR_SD }, pool: opts.pool ?? makePool(), maxLevel: opts.maxLevel ?? 5,
    ...(opts.config ? { config: opts.config } : {}),
  });
  const state = () => db.sessions.get(SESSION)!.state as AdaptiveSessionState;
  const key = (questionId: string) => state().pool.find(q => q.id === questionId)!.correct_index;
  return { db, deps, start, state, key, committer };
}

const assertNoSecrets = (payload: unknown) => {
  const walk = (value: unknown, path: string) => {
    if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}[${i}]`));
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) {
      assert.ok(!SECRET_FIELDS.includes(k), `secret field ${path}.${k} leaked`);
      walk(v, `${path}.${k}`);
    }
  };
  walk(payload, "$");
};

type Live = { done: false; step: number; question: { id: string }; progress: { answered: number; max: number } };
async function runToEnd(s: ReturnType<typeof setup>, answer: (questionId: string) => number) {
  let current = (await s.start()) as Live;
  const served: number[] = [];
  for (let i = 0; i < 25; i++) {
    served.push(s.state().pool.find(q => q.id === current.question.id)!.difficulty);
    const res = await answerAdaptiveSession(s.deps, USER, { session_id: SESSION, step: current.step, question_id: current.question.id, selected_index: answer(current.question.id) });
    if (res.done) return { final: res, served, last: current };
    assertNoSecrets(res);
    current = res as Live;
  }
  throw new Error("did not finish");
}

test("public start, answer and restore payloads never contain keys or feedback", async () => {
  const s = setup();
  const started = await s.start();
  assertNoSecrets(started);
  assert.deepEqual(Object.keys(started.question).sort(), ["difficulty", "id", "options", "prompt", "skill_id", "skill_name", "source_url"]);
  assert.deepEqual(started.progress, { answered: 0, max: 20 });
  assert.equal(started.step, 0);
  const next = await answerAdaptiveSession(s.deps, USER, { session_id: SESSION, step: 0, question_id: started.question.id, selected_index: s.key(started.question.id) });
  assertNoSecrets(next);
  assert.equal(next.done, false);
  assert.equal("correct" in next || "is_correct" in next, false, "no per-step correctness");
  assertNoSecrets(await restoreAdaptiveSession(s.deps, USER, SESSION));
  const pq = publicQuestion(makePool()[0]);
  assertNoSecrets(pq);
  // One exposure row per served question, purpose adaptive.
  assert.deepEqual(s.db.exposures.map(e => e.purpose), ["adaptive", "adaptive"]);
  assert.equal(s.db.exposures[0].question_id, started.question.id);
});

test("answering a non-current question is a 409 and does not advance", async () => {
  const s = setup();
  const started = await s.start();
  const other = s.state().pool.find(q => q.id !== started.question.id)!;
  await assert.rejects(answerAdaptiveSession(s.deps, USER, { session_id: SESSION, step: 0, question_id: other.id, selected_index: 0 }),
    (e: unknown) => e instanceof AdaptiveSessionError && e.status === 409 && e.code === "stale_step");
  assert.equal(s.db.sessions.get(SESSION)!.step, 0);
  assert.equal(s.db.advances, 0);
  const body = adaptiveErrorBody(new AdaptiveSessionError("x", 409, "stale_step"), SESSION);
  assert.deepEqual([body.status, body.body.restore, body.body.session_id], [409, true, SESSION]);
});

test("replaying an old step is a 409 with no second grading", async () => {
  const s = setup();
  const started = await s.start();
  const first = { session_id: SESSION, step: 0, question_id: started.question.id, selected_index: 0 };
  await answerAdaptiveSession(s.deps, USER, first);
  const before = structuredClone(s.state());
  await assert.rejects(answerAdaptiveSession(s.deps, USER, { ...first, selected_index: s.key(started.question.id) }), (e: unknown) => e instanceof AdaptiveSessionError && e.status === 409);
  assert.deepEqual(s.state(), before, "stored steps unchanged");
  assert.equal(s.state().steps.length, 1);
  assert.equal(s.committer.calls.length, 0);
});

test("concurrent double submit of one step: exactly one CAS wins, the other gets 409", async () => {
  const s = setup();
  const started = await s.start();
  const input = { session_id: SESSION, step: 0, question_id: started.question.id, selected_index: 1 };
  const results = await Promise.allSettled([answerAdaptiveSession(s.deps, USER, input), answerAdaptiveSession(s.deps, USER, { ...input, selected_index: 2 })]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  const rejected = results.find(r => r.status === "rejected") as PromiseRejectedResult;
  assert.equal((rejected.reason as AdaptiveSessionError).status, 409);
  assert.equal(s.state().steps.length, 1);
  assert.equal(s.db.advances, 1);
});

test("another user's session id is 404 for answer and restore", async () => {
  const s = setup();
  const started = await s.start();
  const isNotFound = (e: unknown) => e instanceof AdaptiveSessionError && e.status === 404;
  await assert.rejects(answerAdaptiveSession(s.deps, OTHER, { session_id: SESSION, step: 0, question_id: started.question.id, selected_index: 0 }), isNotFound);
  await assert.rejects(restoreAdaptiveSession(s.deps, OTHER, SESSION), isNotFound);
  assert.equal(s.db.sessions.get(SESSION)!.step, 0);
});

test("expired sessions are 410 for answer and restore", async () => {
  const s = setup();
  const started = await s.start();
  s.db.clock = new Date(s.db.clock.getTime() + ADAPTIVE_SESSION_TTL_MS + 1000);
  const gone = (e: unknown) => e instanceof AdaptiveSessionError && e.status === 410;
  await assert.rejects(answerAdaptiveSession(s.deps, USER, { session_id: SESSION, step: 0, question_id: started.question.id, selected_index: 0 }), gone);
  await assert.rejects(restoreAdaptiveSession(s.deps, USER, SESSION), gone);
});

test("stops at the v1 cap of 20 items when precision is never reached", async () => {
  const s = setup({ config: { ...DEFAULT_ADAPTIVE_CONFIG, targetUncertainty: 0 } });
  const { final } = await runToEnd(s, id => (s.key(id) + (id.length % 2)) % 4);
  assert.equal(final.done, true);
  assert.equal(final.total, 20);
  assert.equal(final.stop_reason, "max_items");
  assert.equal(s.db.sessions.get(SESSION)!.status, "completed");
  assert.equal(s.committer.freshCommits(), 1);
  assertV1Invariants(s.committer.calls[0], s.committer.calls[0].review.map(r => ({ question_id: r.id, selected_index: r.selected_index })));
});

test("repeated wrong answers lead to easier questions, never jumping more than one level", async () => {
  const s = setup({ prior: { mean: 3.4, sd: PRIOR_SD } });
  const { served, final } = await runToEnd(s, id => (s.key(id) + 1) % 4);
  assert.ok(served[0] >= 3, `starts near the prior (${served[0]})`);
  for (let i = 1; i < served.length; i++) assert.ok(Math.abs(served[i] - served[i - 1]) <= 1, `jump at ${i}: ${served.join(",")}`);
  assert.ok(served[served.length - 1] < served[0], `ends easier: ${served.join(",")}`);
  assert.equal(served[served.length - 1], 1);
  assert.equal(final.correct, 0);
  assert.equal(final.score, 0);
});

test("final grade passes the v1 RPC invariants and carries review, ability and evidence", async () => {
  const s = setup();
  const { final } = await runToEnd(s, id => (id.endsWith("0") ? s.key(id) : (s.key(id) + 1) % 4));
  const grade = s.committer.calls[0];
  assertV1Invariants(grade, grade.review.map(r => ({ question_id: r.id, selected_index: r.selected_index })));
  assert.equal(grade.assessmentId, SESSION);
  assert.equal(grade.metadata.contextKey, CONTEXT);
  assert.ok(final.total >= DEFAULT_ADAPTIVE_CONFIG.minItems && final.total <= 20);
  assert.equal(final.review.length, final.total);
  assert.ok(final.review.every(r => typeof r.explanation === "string" && typeof r.correct_index === "number"));
  assert.equal(final.questions.length, final.total);
  assertNoSecrets(final.questions);
  assert.equal(final.ability.scope, "this_check_only");
  assert.ok(["insufficient", "low", "moderate", "high"].includes(final.ability.confidence));
  const mean = grade.review.reduce((sum, r) => sum + s.state().pool.find(q => q.id === r.id)!.difficulty, 0) / grade.total;
  assert.equal(grade.metadata.difficulty, Math.min(5, Math.max(1, Math.round(mean))));
  // Ungraded selected feedback appears only for wrong answers.
  assert.ok(final.review.filter(r => r.is_correct).every(r => !("selected_feedback" in r)));
});

test("retrying the final answer after a successful commit returns the stored result without grading again", async () => {
  const s = setup();
  const { final, last } = await runToEnd(s, id => s.key(id));
  const retry = { session_id: SESSION, step: last.step, question_id: last.question.id, selected_index: (s.key(last.question.id) + 1) % 4 };
  const again = await answerAdaptiveSession(s.deps, USER, retry);
  assert.equal(again.done, true);
  assert.deepEqual(again.result, final.result);
  assert.equal(again.score, final.score, "first answer wins; the retry's different option is ignored");
  assert.equal(s.committer.calls.length, 1, "completed session reads the ledger, no new commit");
  assert.equal(s.committer.freshCommits(), 1);
  const restored = await restoreAdaptiveSession(s.deps, USER, SESSION);
  assert.equal(restored.done, true);
  assert.deepEqual(restored.result, final.result);
  // A stale non-final step on a finished session is still a 409.
  await assert.rejects(answerAdaptiveSession(s.deps, USER, { ...retry, step: 0 }), (e: unknown) => e instanceof AdaptiveSessionError && e.status === 409);
});

test("restore is read-only: a pending commit is reported, and only POST finalize commits (once)", async () => {
  const s = setup({ failFirst: true });
  await assert.rejects(runToEnd(s, id => s.key(id)), (e: unknown) => e instanceof AdaptiveSessionError && e.status === 503);
  assert.equal(s.db.sessions.get(SESSION)!.status, "active");
  assert.ok(s.state().done);
  const callsBefore = s.committer.calls.length;
  const pending = await restoreAdaptiveSession(s.deps, USER, SESSION);
  assert.deepEqual(pending, { done: false, status: "pending_commit", session_id: SESSION, progress: { answered: s.state().steps.length, max: 20 } });
  assert.equal(s.committer.calls.length, callsBefore, "GET restore never commits");
  await assert.rejects(finalizeAdaptiveSession(s.deps, OTHER, SESSION), (e: unknown) => e instanceof AdaptiveSessionError && e.status === 404);
  const finalized = await finalizeAdaptiveSession(s.deps, USER, SESSION);
  assert.equal(finalized.done, true);
  assert.equal(s.committer.freshCommits(), 1);
  assert.equal(s.db.sessions.get(SESSION)!.status, "completed");
  const again = await finalizeAdaptiveSession(s.deps, USER, SESSION);
  assert.equal(again.done, true);
  assert.equal(s.committer.calls.length, callsBefore + 1, "completed sessions read the ledger");
  assert.equal((await restoreAdaptiveSession(s.deps, USER, SESSION)).done, true);
});

test("finalize on an unfinished session is a 409 and commits nothing", async () => {
  const s = setup();
  await s.start();
  await assert.rejects(finalizeAdaptiveSession(s.deps, USER, SESSION), (e: unknown) => e instanceof AdaptiveSessionError && e.status === 409);
  assert.equal(s.committer.calls.length, 0);
  assert.ok(adaptiveAnswerRequestSchema.safeParse({ session_id: SESSION, finalize: true }).success);
  assert.equal(adaptiveAnswerRequestSchema.safeParse({ session_id: SESSION, finalize: false }).success, false);
});

test("D17: adaptive grades commit only via v2; a missing v2 is a 503, never a v1 commit", async (t) => {
  const saved = Object.fromEntries(["SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_URL", "LEARNING_V2_EXPOSURE"].map(k => [k, process.env[k]]));
  const previousFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = previousFetch;
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-server-key";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  delete process.env.LEARNING_V2_EXPOSURE; // adaptive must not depend on the flag to avoid v1
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
  const s = setup();
  await runToEnd(s, id => s.key(id));
  const grade = s.committer.calls[0];
  const answers = grade.review.map(r => ({ question_id: r.id, selected_index: r.selected_index }));
  const urls: string[] = [];
  globalThis.fetch = async (url, options) => {
    urls.push(String(url));
    const body = JSON.parse(String(options?.body));
    assert.equal(body.p_grade.metadata.mode, "adaptive");
    assert.equal("evidence" in body.p_grade, false);
    return new Response(JSON.stringify({ code: "PGRST202", message: "missing" }), { status: 404 });
  };
  await assert.rejects(persistCloudSubmission(USER, grade, answers), (e: unknown) => (e as { status?: number }).status === 503);
  assert.equal(urls.length, 1);
  assert.ok(urls[0].endsWith("/rpc/vf_commit_assessment_v2"));
  globalThis.fetch = async (url) => { urls.push(String(url)); return new Response(JSON.stringify({ score: 1, legacyScoreUnchanged: true })); };
  assert.deepEqual(await persistCloudSubmission(USER, grade, answers), { score: 1, legacyScoreUnchanged: true });
  assert.ok(urls[1].endsWith("/rpc/vf_commit_assessment_v2"));
  const { evidence: _evidence, ...noEvidence } = grade;
  void _evidence;
  await assert.rejects(persistCloudSubmission(USER, noEvidence, answers), (e: unknown) => (e as { status?: number }).status === 503);
  assert.equal(urls.length, 2);
});

test("an entitlement refusal at commit surfaces the route's response", async () => {
  const s = setup();
  const refusal = new Response("{}", { status: 403 });
  s.deps.authorizeCommit = async () => refusal;
  await assert.rejects(runToEnd(s, id => s.key(id)), (e: unknown) => e instanceof AdaptiveCommitDenied && e.response === refusal);
  assert.equal(s.committer.calls.length, 0);
});

test("start validates the pool: wrong skill or level above the entitlement cap is rejected", async () => {
  const wrongSkill = makePool().map((q, i) => (i === 0 ? { ...q, skill_id: OTHER } : q));
  await assert.rejects(setup({ pool: wrongSkill }).start(), (e: unknown) => (e as { status?: number }).status === 502);
  await assert.rejects(setup({ maxLevel: 2 }).start(), (e: unknown) => (e as { status?: number }).status === 502);
  await assert.rejects(setup({ pool: makePool([1], ["sql.a"], 2) }).start(), (e: unknown) => (e as { status?: number }).status === 422);
  const capped = setup({ pool: makePool([1, 2]), maxLevel: 2 });
  const { served } = await runToEnd(capped, id => capped.key(id));
  assert.ok(served.every(d => d <= 2));
});

test("pool order is a deterministic shuffle seeded by the session id", () => {
  const pool = makePool();
  assert.deepEqual(seededShuffle(pool, SESSION).map(q => q.id), seededShuffle([...pool].reverse(), SESSION).map(q => q.id));
  assert.notDeepEqual(seededShuffle(pool, SESSION).map(q => q.id), seededShuffle(pool, OTHER).map(q => q.id));
});

test("buildAdaptiveGrade refuses tampered state", () => {
  const pool = makePool();
  const state = {
    version: 1, skillId: SKILL, skillName: "SQL", careerLevel: "foundation", prior: { mean: 1.5, sd: 1.25 }, maxLevel: 5, pool,
    steps: [{ questionId: pool[0].id, difficulty: 1, subskillId: "sql.a", objectiveId: null, correct: true }],
    selected: [(pool[0].correct_index + 1) % 4], currentQuestionId: null, servedOrder: [pool[0].id], config: DEFAULT_ADAPTIVE_CONFIG,
    fallbacks: [], done: { reason: "max_items", limitedCoverage: false },
  } as AdaptiveSessionState;
  assert.throws(() => buildAdaptiveGrade(SESSION, state), (e: unknown) => e instanceof AdaptiveSessionError && e.code === "invalid_state");
});

test("prior: V2 estimate when assessed, else the career-level default", async () => {
  const db = new FakeDb();
  const now = new Date("2026-12-10T00:00:00Z");
  assert.deepEqual(await loadAdaptivePrior(db.client(), USER, SKILL, "foundation", null, now), { mean: PRIOR_MEAN.foundation, sd: PRIOR_SD, source: "career_level" });
  db.priorRows = Array.from({ length: 8 }, (_, i) => ({
    user_id: USER, skill_id: SKILL, question_id: `q${i}`, question_version: 1, family_id: `f${i}`, subskill_id: "sql.a", objective_id: `o${i % 3}`,
    difficulty: 4, purpose: "skill", answered_at: "2026-12-01T00:00:00Z", is_correct: true,
  }));
  const prior = await loadAdaptivePrior(db.client(), USER, SKILL, "foundation", null, now);
  assert.equal(prior.source, "v2_profile");
  assert.ok(prior.mean > PRIOR_MEAN.foundation && prior.sd >= 0.5 && prior.sd <= PRIOR_SD);
});

test("flags: adaptive needs both LEARNING_V2_ADAPTIVE and LEARNING_V2_EXPOSURE", () => {
  assert.equal(adaptiveEnabled({}), false);
  assert.equal(adaptiveEnabled({ LEARNING_V2_ADAPTIVE: "1" }), false);
  assert.equal(adaptiveEnabled({ LEARNING_V2_ADAPTIVE: "1", LEARNING_V2_EXPOSURE: "on" }), true);
});
