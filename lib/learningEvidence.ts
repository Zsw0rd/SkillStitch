// Server-only Learning Engine V2 evidence helpers (DECISIONS D4, D5, D8, D9).
// Never import from client components: these helpers take service-role clients.
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "./supabase/admin";
import { reviewKey } from "./learningEngine/repetition";
import type { LocalQuestion } from "./localMl";

const DAY_MS = 86_400_000;
export const EXPOSURE_WINDOW_DAYS = 90;
export const RECENT_EXPOSURE_DAYS = 7;
export const EXPOSURE_ROW_LIMIT = 3000;
/** DATA_CONTRACTS §4 request limits. */
export const EXPOSURE_LIMITS = { recent: 2000, seen: 5000, families: 5000 } as const;

export type ExposurePurpose = "daily" | "practice" | "skill" | "course" | "adaptive";
export type ExposureHistory = { recent_question_ids: string[]; seen_question_ids: string[]; seen_family_ids: string[] };
/** DATA_CONTRACTS §5 p_evidence row. */
export type AssessmentEvidence = {
  question_id: string;
  question_version: number;
  family_id: string | null;
  skill_id: string;
  subskill_id: string | null;
  objective_id: string | null;
  difficulty: number;
  selected_index: number;
  is_correct: boolean;
  review_key: string;
};

const emptyHistory = (): ExposureHistory => ({ recent_question_ids: [], seen_question_ids: [], seen_family_ids: [] });
const isDemo = (client: unknown) => Boolean((client as { __demoToken?: string } | null)?.__demoToken);

/** DB columns accept 1..100 characters; anything else is recorded as null rather than failing the commit. */
function boundedId(value: unknown): string | null {
  return typeof value === "string" && value.length >= 1 && value.length <= 100 ? value : null;
}

/** Service-role client for evidence reads/writes, or null in demo mode or when unconfigured. */
export function learningEvidenceClient(requestClient: SupabaseClient): SupabaseClient | null {
  if (isDemo(requestClient)) return null;
  try { return createAdminClient(); }
  catch { console.warn("learning_v2_evidence_client_unavailable"); return null; }
}

/** D5 exclusion lists from the learner's own exposures. Never throws; failures yield empty lists. */
export async function loadExposureHistory(adminClient: SupabaseClient | null, userId: string, now: Date = new Date()): Promise<ExposureHistory> {
  if (!adminClient || isDemo(adminClient)) return emptyHistory();
  try {
    const since = new Date(now.getTime() - EXPOSURE_WINDOW_DAYS * DAY_MS).toISOString();
    const { data, error } = await adminClient
      .from("question_exposures")
      .select("question_id, family_id, served_at")
      .eq("user_id", userId)
      .gte("served_at", since)
      .order("served_at", { ascending: false })
      .limit(EXPOSURE_ROW_LIMIT);
    if (error) {
      console.warn("learning_v2_exposure_history_unavailable", { code: error.code });
      return emptyHistory();
    }
    const recentCutoff = now.getTime() - RECENT_EXPOSURE_DAYS * DAY_MS;
    const recent = new Set<string>(), seen = new Set<string>(), families = new Set<string>();
    for (const row of (data || []) as { question_id?: unknown; family_id?: unknown; served_at?: unknown }[]) {
      const questionId = boundedId(row.question_id);
      const servedAt = typeof row.served_at === "string" ? Date.parse(row.served_at) : NaN;
      if (questionId && Number.isFinite(servedAt)) (servedAt >= recentCutoff ? recent : seen).add(questionId);
      const familyId = boundedId(row.family_id);
      if (familyId) families.add(familyId);
    }
    for (const id of recent) seen.delete(id);
    return {
      recent_question_ids: [...recent].slice(0, EXPOSURE_LIMITS.recent),
      seen_question_ids: [...seen].slice(0, EXPOSURE_LIMITS.seen),
      seen_family_ids: [...families].slice(0, EXPOSURE_LIMITS.families),
    };
  } catch (error) {
    console.warn("learning_v2_exposure_history_unavailable", { code: (error as { code?: string } | null)?.code ?? "exception" });
    return emptyHistory();
  }
}

export const MISS_WINDOW_DAYS = 30;
export const DUE_REVIEW_LIMIT = 200;
export type RecentMiss = { objectiveId: string; skillId: string | null; lastMissAt: string };
export type DueReview = { reviewKey: string; skillId: string | null; dueAt: string };

/**
 * Objectives answered incorrectly in the last 30 days and not answered correctly since.
 * Best-effort like loadExposureHistory: failures yield [].
 */
export async function loadRecentMisses(adminClient: SupabaseClient | null, userId: string, now: Date = new Date()): Promise<RecentMiss[]> {
  if (!adminClient || isDemo(adminClient)) return [];
  try {
    const since = new Date(now.getTime() - MISS_WINDOW_DAYS * DAY_MS).toISOString();
    const { data, error } = await adminClient
      .from("question_exposures")
      .select("objective_id, skill_id, is_correct, answered_at")
      .eq("user_id", userId)
      .not("answered_at", "is", null)
      .not("objective_id", "is", null)
      .gte("answered_at", since)
      .order("answered_at", { ascending: true })
      .limit(EXPOSURE_ROW_LIMIT);
    if (error) { console.warn("learning_v2_recent_misses_unavailable", { code: error.code }); return []; }
    const state = new Map<string, RecentMiss | null>();
    for (const row of (data || []) as { objective_id?: unknown; skill_id?: unknown; is_correct?: unknown; answered_at?: unknown }[]) {
      const objectiveId = boundedId(row.objective_id);
      if (!objectiveId || typeof row.answered_at !== "string" || typeof row.is_correct !== "boolean") continue;
      state.set(objectiveId, row.is_correct ? null : { objectiveId, skillId: typeof row.skill_id === "string" ? row.skill_id : null, lastMissAt: row.answered_at });
    }
    return [...state.values()].filter((m): m is RecentMiss => m !== null).sort((a, b) => b.lastMissAt.localeCompare(a.lastMissAt));
  } catch (error) {
    console.warn("learning_v2_recent_misses_unavailable", { code: (error as { code?: string } | null)?.code ?? "exception" });
    return [];
  }
}

/** user_review_schedule rows due at or before `now` (D9). Best-effort: failures yield []. */
export async function loadDueReviews(adminClient: SupabaseClient | null, userId: string, now: Date = new Date()): Promise<DueReview[]> {
  if (!adminClient || isDemo(adminClient)) return [];
  try {
    const { data, error } = await adminClient
      .from("user_review_schedule")
      .select("review_key, skill_id, due_at")
      .eq("user_id", userId)
      .lte("due_at", now.toISOString())
      .order("due_at", { ascending: true })
      .limit(DUE_REVIEW_LIMIT);
    if (error) { console.warn("learning_v2_due_reviews_unavailable", { code: error.code }); return []; }
    return ((data || []) as { review_key?: unknown; skill_id?: unknown; due_at?: unknown }[]).flatMap(row =>
      typeof row.review_key === "string" && typeof row.due_at === "string"
        ? [{ reviewKey: row.review_key, skillId: typeof row.skill_id === "string" ? row.skill_id : null, dueAt: row.due_at }] : []);
  } catch (error) {
    console.warn("learning_v2_due_reviews_unavailable", { code: (error as { code?: string } | null)?.code ?? "exception" });
    return [];
  }
}

/** D4: one row per served question, written by the service role. Best-effort: never throws. */
export async function recordServedExposures(
  adminClient: SupabaseClient | null,
  userId: string,
  sessionId: string,
  purpose: ExposurePurpose,
  questions: LocalQuestion[],
): Promise<void> {
  if (!adminClient || isDemo(adminClient) || !questions.length) return;
  try {
    const rows = questions.map((q) => ({
      user_id: userId,
      session_id: sessionId,
      purpose,
      question_id: q.id,
      question_version: q.version ?? 1,
      family_id: boundedId(q.family_id),
      skill_id: q.skill_id,
      subskill_id: boundedId(q.subskill_id),
      // Taxonomy objective only; authoring objective numbers are never evidence (D11).
      objective_id: boundedId(q.objective_id),
      difficulty: q.difficulty,
    }));
    const { error } = await adminClient
      .from("question_exposures")
      .upsert(rows, { onConflict: "user_id,session_id,question_id", ignoreDuplicates: true });
    if (error) console.warn("learning_v2_exposure_write_failed", { code: error.code });
  } catch (error) {
    console.warn("learning_v2_exposure_write_failed", { code: (error as { code?: string } | null)?.code ?? "exception" });
  }
}

/** p_evidence from the SEALED session questions and the server-computed review. Client input never contributes metadata. */
export function buildEvidence(
  sealedQuestions: LocalQuestion[],
  review: { id: string; selected_index: number; is_correct: boolean }[],
): AssessmentEvidence[] {
  const verdicts = new Map(review.map((r) => [r.id, r]));
  return sealedQuestions.flatMap((q) => {
    const verdict = verdicts.get(q.id);
    if (!verdict) return [];
    const familyId = boundedId(q.family_id), objectiveId = boundedId(q.objective_id);
    return [{
      question_id: q.id,
      question_version: q.version ?? 1,
      family_id: familyId,
      skill_id: q.skill_id,
      subskill_id: boundedId(q.subskill_id),
      objective_id: objectiveId,
      difficulty: q.difficulty,
      selected_index: verdict.selected_index,
      is_correct: verdict.is_correct,
      // D9: objective ?? family ?? question (EvidenceItem.familyId defaults to the question id).
      review_key: reviewKey({ objectiveId, familyId: familyId ?? q.id, questionId: q.id }),
    }];
  });
}
