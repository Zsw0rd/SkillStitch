// Server-only adaptive skill assessments (DECISIONS D2, D5, D7, D16).
// Pure session logic plus a thin adapter over an injected service-role client.
// assessment_sessions.state holds answer keys: never send it to a browser.
import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { nextAdaptiveQuestion } from "./learningEngine/adaptive";
import { DEFAULT_ADAPTIVE_CONFIG, PRIOR_MEAN, PRIOR_SD } from "./learningEngine/config";
import { learningFlags } from "./learningEngine/flags";
import { estimateMastery } from "./learningEngine/mastery";
import type { AdaptiveConfig, AdaptiveStep, CandidateQuestion, CareerLevel, ConfidenceState, DifficultyLevel, EvidenceItem } from "./learningEngine/types";
import { buildEvidence, learningEvidenceClient, recordServedExposures } from "./learningEvidence";
import { exposureToEvidence, type ExposureRow } from "./learningProfile";
import { LearningError, localQuestionSchema, type LocalQuestion } from "./localMl";
import { persistCloudSubmission, type CommitGrade } from "./cloudSubmissions";
import { isProAssessment, requireProAccess } from "./subscriptionEntitlements";

export const ADAPTIVE_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
/** A finished-but-uncommitted session may still commit well inside the 7-day ledger retention (D16). */
export const ADAPTIVE_FINALIZE_WINDOW_MS = 6 * 24 * 60 * 60 * 1000;
/** v1 grading RPC cap (total <= 20). */
export const ADAPTIVE_MAX_ITEMS = 20;
export const ADAPTIVE_MIN_POOL = 6;
export const ADAPTIVE_POOL_REQUEST_LIMIT = 48;
export const DIFFICULTY_LABELS = ["", "Easy", "Moderate", "Intermediate", "Hard", "Expert"] as const;

const stepSchema = z.object({
  questionId: z.string().min(1).max(100),
  difficulty: z.number().int().min(1).max(5).transform(n => n as DifficultyLevel),
  subskillId: z.string().nullable(),
  objectiveId: z.string().nullable(),
  correct: z.boolean(),
});
const configSchema = z.object({
  minItems: z.number().int().min(1).max(ADAPTIVE_MAX_ITEMS),
  maxItems: z.number().int().min(1).max(ADAPTIVE_MAX_ITEMS),
  targetUncertainty: z.number().min(0),
  minCoverage: z.number().int().min(0),
  maxStep: z.number().int().min(1).max(4),
});
export const adaptiveStateSchema = z.object({
  version: z.literal(1),
  skillId: z.string().uuid(),
  skillName: z.string().min(1).max(160),
  careerLevel: z.enum(["foundation", "intermediate"]),
  contextKey: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  prior: z.object({ mean: z.number().finite(), sd: z.number().positive().finite() }),
  maxLevel: z.number().int().min(1).max(5),
  pool: z.array(localQuestionSchema).min(1).max(60),
  steps: z.array(stepSchema).max(ADAPTIVE_MAX_ITEMS),
  selected: z.array(z.number().int().min(-1).max(5)).max(ADAPTIVE_MAX_ITEMS),
  currentQuestionId: z.string().min(1).max(100).nullable(),
  servedOrder: z.array(z.string().min(1).max(100)).max(ADAPTIVE_MAX_ITEMS),
  config: configSchema,
  fallbacks: z.array(z.string().max(300)).max(ADAPTIVE_MAX_ITEMS),
  done: z.object({ reason: z.enum(["precision_reached", "max_items", "pool_exhausted"]), limitedCoverage: z.boolean() }).nullable(),
});
export type AdaptiveSessionState = z.infer<typeof adaptiveStateSchema>;

export const adaptiveStartSchema = z.object({ skill_id: z.string().uuid() }).strict();
export const adaptiveAnswerSchema = z.object({
  session_id: z.string().uuid(),
  step: z.number().int().min(0).max(ADAPTIVE_MAX_ITEMS),
  question_id: z.string().min(1).max(100),
  selected_index: z.number().int().min(-1).max(5),
}).strict();
export type AdaptiveAnswerInput = z.infer<typeof adaptiveAnswerSchema>;
/** POST variant that performs the pending idempotent commit (restore is read-only). */
export const adaptiveFinalizeSchema = z.object({ session_id: z.string().uuid(), finalize: z.literal(true) }).strict();
export const adaptiveAnswerRequestSchema = z.union([adaptiveAnswerSchema, adaptiveFinalizeSchema]);

export type AdaptiveErrorCode = "not_found" | "stale_step" | "expired" | "invalid_answer" | "unavailable" | "invalid_state";
export class AdaptiveSessionError extends LearningError {
  constructor(message: string, status: number, public code: AdaptiveErrorCode) { super(message, status); }
}
/** The route's entitlement check refused the commit; send its response unchanged. */
export class AdaptiveCommitDenied extends Error {
  constructor(public response: Response) { super("commit denied"); }
}

const notFound = () => new AdaptiveSessionError("This skill check was not found.", 404, "not_found");
const stale = () => new AdaptiveSessionError("This question was already answered or is no longer current. Your check has been restored to its current question.", 409, "stale_step");
const expired = () => new AdaptiveSessionError("This skill check has expired. Start a new one.", 410, "expired");
const invalidState = () => new AdaptiveSessionError("This skill check could not be continued. Start a new one.", 500, "invalid_state");
const storage = () => new AdaptiveSessionError("Your skill check could not be saved. Try again shortly.", 503, "unavailable");

/** D13 flags: adaptive sessions depend on exposure evidence and the v2 commit path. */
export const adaptiveEnabled = (env: Record<string, string | undefined> = process.env) => {
  const flags = learningFlags(env);
  return flags.adaptive && flags.exposure;
};
export const isDemoClient = (client: unknown) => Boolean((client as { __demoToken?: string } | null)?.__demoToken);

export type PublicAdaptiveQuestion = Pick<LocalQuestion, "id" | "prompt" | "options" | "skill_id" | "skill_name" | "difficulty" | "source_url">;
/** Allow-list: keys, explanations, feedback and authoring ids never leave the server. */
export function publicQuestion(q: LocalQuestion): PublicAdaptiveQuestion {
  return { id: q.id, prompt: q.prompt, options: [...q.options], skill_id: q.skill_id, skill_name: q.skill_name, difficulty: q.difficulty, source_url: q.source_url };
}

const toCandidate = (q: LocalQuestion): CandidateQuestion => ({
  id: q.id, version: q.version ?? 1, familyId: q.family_id || q.id, skillId: q.skill_id,
  subskillId: q.subskill_id ?? null, objectiveId: q.objective_id ?? null,
  difficulty: q.difficulty as DifficultyLevel, optionCount: q.option_count ?? q.options.length,
});

/** Deterministic shuffle keyed by the session id (sort by sha256(seed, id)). */
export function seededShuffle<T extends { id: string }>(items: T[], seed: string): T[] {
  const rank = (id: string) => createHash("sha256").update(`${seed}\u0000${id}`).digest("hex");
  return items.map(item => ({ item, key: rank(item.id) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.item.id.localeCompare(b.item.id)))
    .map(({ item }) => item);
}

function decide(state: Pick<AdaptiveSessionState, "prior" | "pool" | "servedOrder" | "config">, steps: AdaptiveStep[]) {
  return nextAdaptiveQuestion({
    prior: state.prior, steps, pool: state.pool.map(toCandidate), servedIds: new Set(state.servedOrder), config: state.config,
  });
}

// ---------------------------------------------------------------------------
// Prior (D2): the learner's V2 estimate for this skill, else the career-level default.
// ---------------------------------------------------------------------------
type PriorClient = Pick<SupabaseClient, "from">;
export type AdaptivePrior = { mean: number; sd: number; source: "v2_profile" | "career_level" };

export async function loadAdaptivePrior(
  client: PriorClient, userId: string, skillId: string, careerLevel: CareerLevel, legacyScore: number | null, now: Date = new Date(),
): Promise<AdaptivePrior> {
  const fallback: AdaptivePrior = { mean: PRIOR_MEAN[careerLevel], sd: PRIOR_SD, source: "career_level" };
  try {
    const { data, error } = await client.from("question_exposures")
      .select("question_id, question_version, family_id, skill_id, subskill_id, objective_id, difficulty, purpose, answered_at, is_correct")
      .eq("user_id", userId).eq("skill_id", skillId).not("answered_at", "is", null)
      .order("answered_at", { ascending: false }).limit(3000);
    if (error) return fallback;
    const evidence = ((data ?? []) as ExposureRow[]).map(exposureToEvidence).filter((e): e is EvidenceItem => e !== null && e.skillId === skillId);
    // Same inputs as loadLearningProfile: evidence plus the legacy score as a weak prior.
    const estimate = estimateMastery(evidence, { careerLevel, now, legacyScore });
    if (estimate.confidence === "unassessed" || estimate.ability === null || estimate.uncertainty === null) return fallback;
    return { mean: estimate.ability, sd: Math.min(PRIOR_SD, Math.max(0.5, estimate.uncertainty)), source: "v2_profile" };
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// Thin DB adapter (service role).
// ---------------------------------------------------------------------------
export type AdaptiveSessionRow = {
  id: string; user_id: string; skill_id: string | null; state: unknown; step: number;
  status: "active" | "completed" | "expired"; expires_at: string; created_at?: string | null;
};
export type CommitFn = (userId: string, grade: CommitGrade, answers: { question_id: string; selected_index: number }[]) => Promise<Record<string, unknown>>;
export type AdaptiveDeps = {
  /** Service-role client: assessment_sessions, question_exposures, vf_submission_ledger. */
  db: SupabaseClient;
  /** persistCloudSubmission in production (v2 commit, ledger idempotent). */
  commit: CommitFn;
  /** Mirrors the v1 submit route's entitlement re-check; return a response to refuse the commit. */
  authorizeCommit?: (difficulty: number) => Promise<Response | null>;
  recordExposure?: boolean;
  now?: () => Date;
};

async function loadRow(db: SupabaseClient, id: string, userId: string): Promise<AdaptiveSessionRow | null> {
  const { data, error } = await db.from("assessment_sessions")
    .select("id, user_id, skill_id, state, step, status, expires_at, created_at")
    .eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) throw storage();
  // Ownership is part of the query; a defensive re-check keeps a mis-scoped adapter from leaking.
  return data && (data as AdaptiveSessionRow).user_id === userId ? (data as AdaptiveSessionRow) : null;
}

async function advance(db: SupabaseClient, id: string, userId: string, expectedStep: number, state: AdaptiveSessionState): Promise<boolean> {
  const { data, error } = await db.rpc("vf_advance_assessment_session", { p_id: id, p_user_id: userId, p_expected_step: expectedStep, p_state: state });
  if (error) throw storage();
  return data === true;
}

async function markCompleted(db: SupabaseClient, id: string, userId: string, now: Date) {
  try {
    const { error } = await db.from("assessment_sessions").update({ status: "completed", updated_at: now.toISOString() })
      .eq("id", id).eq("user_id", userId).eq("status", "active");
    if (error) console.warn("adaptive_session_complete_failed", { code: error.code });
  } catch { console.warn("adaptive_session_complete_failed", { code: "exception" }); }
}

function parseState(raw: unknown): AdaptiveSessionState {
  const parsed = adaptiveStateSchema.safeParse(raw);
  if (!parsed.success) throw invalidState();
  return parsed.data;
}

const isExpired = (row: AdaptiveSessionRow, now: Date) => row.status === "expired" || Date.parse(row.expires_at) <= now.getTime();
const progress = (state: AdaptiveSessionState) => ({ answered: state.steps.length, max: state.config.maxItems });

function questionPayload(sessionId: string, step: number, state: AdaptiveSessionState, expiresAt: string) {
  const current = state.pool.find(q => q.id === state.currentQuestionId);
  if (!current) throw invalidState();
  return {
    done: false as const, session_id: sessionId, step, question: publicQuestion(current), progress: progress(state),
    difficulty: current.difficulty, difficultyLabel: DIFFICULTY_LABELS[current.difficulty], expires_at: expiresAt,
  };
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
export type StartAdaptiveInput = {
  userId: string;
  skill: { id: string; name: string };
  careerLevel: CareerLevel;
  contextKey?: string;
  prior: { mean: number; sd: number };
  pool: LocalQuestion[];
  maxLevel: number;
  sessionId?: string;
  config?: AdaptiveConfig;
};

export async function startAdaptiveSession(deps: AdaptiveDeps, input: StartAdaptiveInput) {
  const now = deps.now?.() ?? new Date();
  const sessionId = input.sessionId ?? randomUUID();
  if (input.pool.some(q => q.skill_id !== input.skill.id || q.difficulty > input.maxLevel))
    throw new LearningError("Invalid assessment skill mapping.", 502);
  const unique = [...new Map(input.pool.map(q => [q.id, q])).values()];
  if (unique.length < ADAPTIVE_MIN_POOL)
    throw new LearningError("There are not enough unseen questions for an adaptive check on this skill yet. Try practice instead, or come back later.", 422);
  const config = { ...(input.config ?? DEFAULT_ADAPTIVE_CONFIG) };
  config.maxItems = Math.min(config.maxItems, ADAPTIVE_MAX_ITEMS);
  config.minItems = Math.min(config.minItems, config.maxItems);
  const base: AdaptiveSessionState = {
    version: 1, skillId: input.skill.id, skillName: input.skill.name, careerLevel: input.careerLevel,
    ...(input.contextKey && /^[a-f0-9]{64}$/.test(input.contextKey) ? { contextKey: input.contextKey } : {}),
    prior: { mean: input.prior.mean, sd: input.prior.sd }, maxLevel: input.maxLevel,
    pool: seededShuffle(unique, sessionId).slice(0, 60), steps: [], selected: [], currentQuestionId: null, servedOrder: [],
    config, fallbacks: [], done: null,
  };
  const decision = decide(base, []);
  if (decision.done) throw new LearningError("The question bank does not yet cover this skill.", 422);
  const state = adaptiveStateSchema.parse({
    ...base, currentQuestionId: decision.question.id, servedOrder: [decision.question.id],
    fallbacks: decision.fallback ? [decision.fallback] : [],
  });
  const expiresAt = new Date(now.getTime() + ADAPTIVE_SESSION_TTL_MS).toISOString();
  const { error } = await deps.db.from("assessment_sessions").insert({
    id: sessionId, user_id: input.userId, skill_id: input.skill.id, purpose: "adaptive", state, step: 0, status: "active", expires_at: expiresAt,
  });
  if (error) throw storage();
  const first = state.pool.find(q => q.id === state.currentQuestionId)!;
  if (deps.recordExposure) await recordServedExposures(deps.db, input.userId, sessionId, "adaptive", [first]);
  return questionPayload(sessionId, 0, state, expiresAt);
}

// ---------------------------------------------------------------------------
// Grading (server-side, from stored keys only)
// ---------------------------------------------------------------------------
/** Same shape as gradeAssessment(): commits as purpose "skill" with one skill (D16). */
export function buildAdaptiveGrade(sessionId: string, state: AdaptiveSessionState) {
  const byId = new Map(state.pool.map(q => [q.id, q]));
  const answered = state.steps.map(step => byId.get(step.questionId));
  if (!answered.length || answered.length > ADAPTIVE_MAX_ITEMS || answered.some(q => !q) || state.selected.length !== answered.length) throw invalidState();
  const questions = answered as LocalQuestion[];
  let correct = 0;
  const review = questions.map((question, i) => {
    const selected = state.selected[i];
    const is_correct = selected === question.correct_index;
    if (is_correct !== state.steps[i].correct) throw invalidState();
    if (is_correct) correct++;
    const selectedFeedback = question.option_feedback?.[selected];
    return { id: question.id, selected_index: selected, correct_index: question.correct_index, explanation: question.explanation, is_correct,
      ...(selectedFeedback && !is_correct ? { selected_feedback: selectedFeedback } : {}) };
  });
  const total = questions.length;
  const score = Math.round(correct / total * 100);
  const meanDifficulty = questions.reduce((sum, q) => sum + q.difficulty, 0) / total;
  const metadata = {
    purpose: "skill" as const,
    // D17: vf_commit_assessment_v2 keeps the legacy user_skill_scores value for adaptive grades.
    mode: "adaptive" as const,
    difficulty: Math.min(5, Math.max(1, Math.round(meanDifficulty))),
    skillId: state.skillId,
    ...(state.contextKey ? { contextKey: state.contextKey } : {}),
  };
  return {
    assessmentId: sessionId, metadata, correct, total, score,
    skills: [{ skill_id: state.skillId, skill_name: state.skillName, correct, total, score }],
    review,
    // Server-only: built from stored questions and server verdicts, stripped before storage (D8).
    evidence: buildEvidence(questions, review),
  };
}

function abilitySummary(state: AdaptiveSessionState, now: Date) {
  const byId = new Map(state.pool.map(q => [q.id, q]));
  const at = now.toISOString();
  const evidence: EvidenceItem[] = state.steps.map(step => {
    const q = byId.get(step.questionId)!;
    return {
      questionId: q.id, questionVersion: q.version ?? 1, familyId: q.family_id || q.id, skillId: q.skill_id,
      subskillId: step.subskillId, objectiveId: step.objectiveId, difficulty: step.difficulty as DifficultyLevel,
      optionCount: q.option_count ?? q.options.length, correct: step.correct, answeredAt: at, purpose: "adaptive",
    };
  });
  const estimate = estimateMastery(evidence, { careerLevel: state.careerLevel, now });
  return {
    scope: "this_check_only" as const,
    label: "Estimate from this check only",
    confidence: estimate.confidence as ConfidenceState,
    knowledgeScore: estimate.knowledgeScore,
    scoreRange: estimate.scoreRange,
  };
}

function finalPayload(sessionId: string, state: AdaptiveSessionState, grade: ReturnType<typeof buildAdaptiveGrade>, result: unknown, now: Date) {
  const byId = new Map(state.pool.map(q => [q.id, q]));
  return {
    done: true as const,
    session_id: sessionId,
    result: result ?? null,
    score: grade.score, correct: grade.correct, total: grade.total,
    questions: state.steps.map(step => publicQuestion(byId.get(step.questionId)!)),
    review: grade.review,
    ability: abilitySummary(state, now),
    stop_reason: state.done?.reason ?? null,
    limited_coverage: state.done?.limitedCoverage ?? false,
    fallbacks: state.fallbacks,
    progress: progress(state),
  };
}

async function finalize(deps: AdaptiveDeps, userId: string, sessionId: string, state: AdaptiveSessionState, now: Date) {
  const grade = buildAdaptiveGrade(sessionId, state);
  const denied = await deps.authorizeCommit?.(grade.metadata.difficulty);
  if (denied) throw new AdaptiveCommitDenied(denied);
  const answers = grade.review.map(r => ({ question_id: r.id, selected_index: r.selected_index }));
  // Idempotent: vf_commit_assessment_v2 returns the ledger result on replay with no new evidence.
  const result = await deps.commit(userId, grade, answers);
  await markCompleted(deps.db, sessionId, userId, now);
  return finalPayload(sessionId, state, grade, result, now);
}

async function storedResult(deps: AdaptiveDeps, userId: string, sessionId: string, state: AdaptiveSessionState, now: Date) {
  const { data, error } = await deps.db.from("vf_submission_ledger").select("user_id, status, result").eq("id", sessionId).eq("user_id", userId).maybeSingle();
  if (error) throw storage();
  const row = data as { user_id?: string; status?: string; result?: unknown } | null;
  const result = row && row.user_id === userId && row.status === "completed" ? row.result : null;
  return finalPayload(sessionId, state, buildAdaptiveGrade(sessionId, state), result, now);
}

const pendingCommit = (sessionId: string, state: AdaptiveSessionState) =>
  ({ done: false as const, status: "pending_commit" as const, session_id: sessionId, progress: progress(state) });

/**
 * A finished session: return the stored result, or (POST paths only, `commit`)
 * finish an interrupted commit idempotently. Never grades again.
 */
async function settleFinished(
  deps: AdaptiveDeps, userId: string, row: AdaptiveSessionRow, state: AdaptiveSessionState,
  retry: AdaptiveAnswerInput | null, now: Date, commit: boolean,
) {
  if (!state.done) throw stale();
  if (retry) {
    const last = state.steps.length - 1;
    if (retry.step !== last || retry.question_id !== state.steps[last]?.questionId) throw stale();
  }
  if (row.status === "completed") return storedResult(deps, userId, row.id, state, now);
  if (!commit) return pendingCommit(row.id, state);
  const createdAt = Date.parse(row.created_at ?? "") || Date.parse(row.expires_at) - ADAPTIVE_SESSION_TTL_MS;
  if (row.status !== "active" || !(now.getTime() - createdAt < ADAPTIVE_FINALIZE_WINDOW_MS)) throw expired();
  return finalize(deps, userId, row.id, state, now);
}

// ---------------------------------------------------------------------------
// Answer / restore
// ---------------------------------------------------------------------------
export async function answerAdaptiveSession(deps: AdaptiveDeps, userId: string, input: AdaptiveAnswerInput) {
  const now = deps.now?.() ?? new Date();
  const row = await loadRow(deps.db, input.session_id, userId);
  if (!row) throw notFound();
  const state = parseState(row.state);
  if (state.done || row.status === "completed") return settleFinished(deps, userId, row, state, input, now, true);
  if (row.status !== "active" || isExpired(row, now)) throw expired();
  if (input.step !== row.step || input.step !== state.steps.length || input.question_id !== state.currentQuestionId) throw stale();
  const question = state.pool.find(q => q.id === input.question_id);
  if (!question) throw invalidState();
  if (input.selected_index >= question.options.length)
    throw new AdaptiveSessionError("Invalid answer option.", 400, "invalid_answer");

  const correct = input.selected_index === question.correct_index;
  const steps: AdaptiveStep[] = [...state.steps, {
    questionId: question.id, difficulty: question.difficulty as DifficultyLevel,
    subskillId: question.subskill_id ?? null, objectiveId: question.objective_id ?? null, correct,
  }];
  const decision = decide(state, steps);
  const next: AdaptiveSessionState = { ...state, steps, selected: [...state.selected, input.selected_index] };
  if (decision.done) {
    next.currentQuestionId = null;
    next.done = { reason: decision.reason, limitedCoverage: decision.limitedCoverage };
  } else {
    next.currentQuestionId = decision.question.id;
    next.servedOrder = [...state.servedOrder, decision.question.id];
    if (decision.fallback) next.fallbacks = [...state.fallbacks, decision.fallback];
  }
  const nextState = adaptiveStateSchema.parse(next);

  if (!(await advance(deps.db, row.id, userId, input.step, nextState))) {
    // Lost the compare-and-swap: a double submit, a forked tab or a replay. Never grade twice.
    const fresh = await loadRow(deps.db, row.id, userId);
    if (fresh) {
      const freshState = parseState(fresh.state);
      if (freshState.done || fresh.status === "completed") return settleFinished(deps, userId, fresh, freshState, input, now, true);
    }
    throw stale();
  }
  if (nextState.done) return finalize(deps, userId, row.id, nextState, now);
  const served = nextState.pool.find(q => q.id === nextState.currentQuestionId)!;
  if (deps.recordExposure) await recordServedExposures(deps.db, userId, row.id, "adaptive", [served]);
  return questionPayload(row.id, input.step + 1, nextState, row.expires_at);
}

export async function restoreAdaptiveSession(deps: AdaptiveDeps, userId: string, sessionId: string) {
  const now = deps.now?.() ?? new Date();
  const row = await loadRow(deps.db, sessionId, userId);
  if (!row) throw notFound();
  const state = parseState(row.state);
  // Read-only: a finished-but-uncommitted session reports pending_commit; the client POSTs finalize.
  if (state.done || row.status === "completed") return settleFinished(deps, userId, row, state, null, now, false);
  if (row.status !== "active" || isExpired(row, now)) throw expired();
  return questionPayload(row.id, row.step, state, row.expires_at);
}

/** POST finalize: commit a finished session (idempotent via the ledger), or return its stored result. */
export async function finalizeAdaptiveSession(deps: AdaptiveDeps, userId: string, sessionId: string) {
  const now = deps.now?.() ?? new Date();
  const row = await loadRow(deps.db, sessionId, userId);
  if (!row) throw notFound();
  const state = parseState(row.state);
  if (!state.done) {
    if (row.status !== "active" || isExpired(row, now)) throw expired();
    throw stale();
  }
  return settleFinished(deps, userId, row, state, null, now, true);
}

/** JSON error body for routes; a 409 tells the client how to resynchronise. */
export function adaptiveErrorBody(error: unknown, sessionId?: string): { status: number; body: Record<string, unknown> } {
  if (error instanceof AdaptiveSessionError) {
    return {
      status: error.status,
      body: { error: error.message, code: error.code, ...(error.code === "stale_step" && sessionId ? { session_id: sessionId, restore: true } : {}) },
    };
  }
  if (error instanceof LearningError) return { status: error.status, body: { error: error.message } };
  return { status: 500, body: { error: "Your skill check could not be updated. Try again shortly." } };
}

/** Production wiring: service-role store, v2 commit, and the v1 submit route's entitlement re-check. */
export function productionAdaptiveDeps(requestClient: SupabaseClient, user: Parameters<typeof requireProAccess>[1]): AdaptiveDeps {
  const db = learningEvidenceClient(requestClient);
  if (!db) throw storage();
  return {
    db,
    commit: (userId, grade, answers) => persistCloudSubmission<Record<string, unknown>>(userId, grade, answers),
    authorizeCommit: async (difficulty) => (isProAssessment("skill", difficulty) ? requireProAccess(requestClient, user) : null),
    recordExposure: learningFlags().exposure,
  };
}
