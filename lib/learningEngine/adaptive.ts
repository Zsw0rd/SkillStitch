import { DEFAULT_ADAPTIVE_CONFIG } from "./config";
import { gridPosterior } from "./mastery";
import type { AdaptiveConfig, AdaptiveDecision, AdaptiveStep, CandidateQuestion, DifficultyLevel } from "./types";

export type AdaptiveState = {
  prior: { mean: number; sd: number };
  steps: AdaptiveStep[];
  pool: CandidateQuestion[];
  servedIds: Set<string>;
  config?: AdaptiveConfig;
  subskillIds?: string[];
};

const clampDiff = (n: number) => Math.min(5, Math.max(1, n)) as DifficultyLevel;

/** optionCounts: per-question map or one number; unknown questions assume 4 options. */
export function posteriorFromSteps(prior: { mean: number; sd: number }, steps: AdaptiveStep[], optionCounts: Record<string, number> | number = {}) {
  const oc = (id: string) => (typeof optionCounts === "number" ? optionCounts : optionCounts[id]) ?? 4;
  const { mean, sd } = gridPosterior(prior, steps.map(s => ({ difficulty: s.difficulty, optionCount: oc(s.questionId), correct: s.correct, weight: 1 })));
  return { mean, sd };
}

export function nextAdaptiveQuestion(state: AdaptiveState): AdaptiveDecision {
  const cfg = state.config ?? DEFAULT_ADAPTIVE_CONFIG;
  const { steps, pool } = state;
  const served = new Set([...state.servedIds, ...steps.map(s => s.questionId)]);
  const allowed = state.subskillIds?.length ? new Set(state.subskillIds) : null;
  const usable = pool.filter(q => !allowed || (q.subskillId !== null && allowed.has(q.subskillId)));
  const candidates = usable.filter(q => !served.has(q.id));

  // Coverage unit: subskills when the pool has any, else objectives.
  const bySubskill = usable.some(q => q.subskillId);
  const unit = (x: { subskillId: string | null; objectiveId: string | null }) => (bySubskill ? x.subskillId : x.objectiveId);
  const available = new Set(usable.map(unit).filter(Boolean)).size;
  const covered = new Set(steps.map(unit).filter(Boolean)).size;
  const coverageMet = covered >= Math.min(cfg.minCoverage, available);

  const counts = Object.fromEntries(pool.map(q => [q.id, q.optionCount]));
  const post = posteriorFromSteps(state.prior, steps, counts);

  if (steps.length >= cfg.minItems && post.sd <= cfg.targetUncertainty && coverageMet) return { done: true, reason: "precision_reached", limitedCoverage: false };
  if (steps.length >= cfg.maxItems) return { done: true, reason: "max_items", limitedCoverage: !coverageMet };
  if (!candidates.length) return { done: true, reason: "pool_exhausted", limitedCoverage: !coverageMet };

  // Target difficulty: round the posterior mean, move at most maxStep from the last served level.
  const raw = clampDiff(Math.round(steps.length ? post.mean : state.prior.mean));
  const prev = steps.length ? steps[steps.length - 1].difficulty : null;
  const target = prev === null ? raw : clampDiff(Math.min(prev + cfg.maxStep, Math.max(prev - cfg.maxStep, raw)));

  // Least-covered group first; ties -> lowest accuracy so far, then id order.
  const group = (x: { subskillId: string | null; objectiveId: string | null }) => unit(x) ?? "";
  const stats = new Map<string, { n: number; right: number }>();
  for (const s of steps) { const k = group(s); const v = stats.get(k) ?? { n: 0, right: 0 }; v.n++; if (s.correct) v.right++; stats.set(k, v); }
  const keys = [...new Set(candidates.map(group))].sort((a, b) => {
    const sa = stats.get(a) ?? { n: 0, right: 0 }, sb = stats.get(b) ?? { n: 0, right: 0 };
    const acc = (s: { n: number; right: number }) => (s.n ? s.right / s.n : 0);
    return sa.n - sb.n || acc(sa) - acc(sb) || a.localeCompare(b);
  });
  const key = keys[0];
  const inGroup = candidates.filter(q => group(q) === key);
  const question = inGroup.find(q => q.difficulty === target)
    ?? [...inGroup].sort((a, b) => Math.abs(a.difficulty - target) - Math.abs(b.difficulty - target) || a.difficulty - b.difficulty)[0];
  const fallback = question.difficulty === target ? null
    : `No unseen level ${target} question is available${key ? ` for ${key}` : ""}; using level ${question.difficulty} instead.`;
  return { done: false, targetDifficulty: target, subskillId: question.subskillId, question, fallback };
}
