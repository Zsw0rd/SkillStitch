import {
  CONFIDENCE, DELAYED_REVIEW_MIN_DAYS, GRID, INDEPENDENCE, PRIOR_MEAN, PRIOR_SD, RECENCY_FLOOR,
  RECENCY_HALF_SCALE_DAYS, REFERENCE_LEVEL, SLOPE,
} from "./config";
import { reviewKey } from "./repetition";
import type {
  CareerLevel, ConfidenceState, EvidenceItem, MasteryEstimate, PracticalEvidence, RetentionEstimate, ReviewState, SkillProfile,
} from "./types";

const DAY_MS = 86_400_000;
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const logit = (p: number) => Math.log(p / (1 - p));

export type MasteryOptions = { careerLevel: CareerLevel; now: Date; legacyScore?: number | null; taxonomyMapped?: boolean };
export type GridItem = { difficulty: number; optionCount: number; correct: boolean; weight: number };

export const scoreFromAbility = (theta: number, level: CareerLevel) => Math.round(100 * sigmoid(SLOPE * (theta - REFERENCE_LEVEL[level])));
/** Inverse of scoreFromAbility; score is clamped to 5..95 so the prior stays finite and weak. */
export const abilityFromScore = (score: number, level: CareerLevel) =>
  REFERENCE_LEVEL[level] + logit(Math.min(95, Math.max(5, score)) / 100) / SLOPE;

export function recencyWeight(answeredAt: string, now: Date): number {
  const ageDays = Math.max(0, (now.getTime() - new Date(answeredAt).getTime()) / DAY_MS);
  return Math.max(RECENCY_FLOOR, Math.exp(-ageDays / RECENCY_HALF_SCALE_DAYS));
}

/** Normal prior x weighted-likelihood posterior on the grid. */
export function gridPosterior(prior: { mean: number; sd: number }, items: GridItem[]) {
  const logp = GRID.map(t => -0.5 * ((t - prior.mean) / prior.sd) ** 2);
  for (const it of items) {
    const g = 1 / Math.max(2, it.optionCount);
    GRID.forEach((t, i) => {
      const p = g + (1 - g) * sigmoid(SLOPE * (t - it.difficulty));
      logp[i] += it.weight * Math.log(it.correct ? p : 1 - p);
    });
  }
  const max = Math.max(...logp);
  const raw = logp.map(l => Math.exp(l - max));
  const total = raw.reduce((a, b) => a + b, 0);
  const probs = raw.map(r => r / total);
  const mean = GRID.reduce((a, t, i) => a + t * probs[i], 0);
  const sd = Math.sqrt(GRID.reduce((a, t, i) => a + probs[i] * (t - mean) ** 2, 0));
  return { mean, sd, probs };
}

function percentile(probs: number[], q: number): number {
  let c = 0;
  for (let i = 0; i < probs.length; i++) { c += probs[i]; if (c >= q) return GRID[i]; }
  return GRID[GRID.length - 1];
}

/** Chronological independence x recency weights. */
function weigh(evidence: EvidenceItem[], now: Date) {
  const sorted = [...evidence].sort((a, b) => a.answeredAt.localeCompare(b.answeredAt) || a.questionId.localeCompare(b.questionId));
  const questions = new Set<string>();
  const families = new Set<string>();
  return sorted.map(item => {
    const family = item.familyId || item.questionId;
    const independence = questions.has(item.questionId) ? INDEPENDENCE.repeatQuestion
      : families.has(family) ? INDEPENDENCE.sameFamily : INDEPENDENCE.newFamily;
    questions.add(item.questionId);
    families.add(family);
    return { item, family, weight: independence * recencyWeight(item.answeredAt, now) };
  });
}

export function estimateMastery(evidence: EvidenceItem[], opts: MasteryOptions): MasteryEstimate {
  const { careerLevel: level, now } = opts;
  const hasLegacy = typeof opts.legacyScore === "number" && Number.isFinite(opts.legacyScore);
  const base: MasteryEstimate = {
    ability: null, uncertainty: null, knowledgeScore: null, scoreRange: null, confidence: "unassessed",
    effectiveEvidence: 0, independentQuestions: 0, distinctObjectives: 0, distinctSubskills: 0, lastEvidenceAt: null, usesLegacyPrior: false,
  };
  if (!evidence.length && !hasLegacy) return base;

  const usesLegacyPrior = hasLegacy;
  const prior = { mean: hasLegacy ? abilityFromScore(opts.legacyScore as number, level) : PRIOR_MEAN[level], sd: PRIOR_SD };
  const weighed = weigh(evidence, now);
  const post = gridPosterior(prior, weighed.map(w => ({ difficulty: w.item.difficulty, optionCount: w.item.optionCount, correct: w.item.correct, weight: w.weight })));
  const effectiveEvidence = weighed.reduce((a, w) => a + w.weight, 0);
  const distinctObjectives = new Set(evidence.map(e => e.objectiveId).filter(Boolean)).size;
  const distinctSubskills = new Set(evidence.map(e => e.subskillId).filter(Boolean)).size;
  const lastEvidenceAt = evidence.reduce<string | null>((m, e) => (m === null || e.answeredAt > m ? e.answeredAt : m), null);
  const ageDays = lastEvidenceAt ? (now.getTime() - new Date(lastEvidenceAt).getTime()) / DAY_MS : Infinity;

  const c = CONFIDENCE;
  let confidence: ConfidenceState;
  if (!evidence.length) confidence = "insufficient"; // legacy alone is never confident
  else if (effectiveEvidence < c.insufficient.minEffective || distinctObjectives < c.insufficient.minObjectives) confidence = "insufficient";
  else if (post.sd <= c.high.maxSd && effectiveEvidence >= c.high.minEffective && distinctObjectives >= c.high.minObjectives
    && (!opts.taxonomyMapped || distinctSubskills >= c.high.minSubskills) && ageDays <= c.high.maxAgeDays) confidence = "high";
  else if (post.sd <= c.moderate.maxSd && effectiveEvidence >= c.moderate.minEffective && distinctObjectives >= c.moderate.minObjectives) confidence = "moderate";
  else confidence = "low";

  const known = confidence !== "insufficient";
  return {
    ability: post.mean,
    uncertainty: post.sd,
    knowledgeScore: known ? scoreFromAbility(post.mean, level) : null,
    scoreRange: [scoreFromAbility(percentile(post.probs, 0.1), level), scoreFromAbility(percentile(post.probs, 0.9), level)],
    confidence,
    effectiveEvidence,
    independentQuestions: new Set(weighed.map(w => w.family)).size,
    distinctObjectives,
    distinctSubskills,
    lastEvidenceAt,
    usesLegacyPrior,
  };
}

/** Per-subskill estimates; subskills never inherit the legacy prior. */
export function estimateSubskills(evidence: EvidenceItem[], opts: MasteryOptions): Record<string, MasteryEstimate> {
  const groups = new Map<string, EvidenceItem[]>();
  for (const e of evidence) if (e.subskillId) groups.set(e.subskillId, [...(groups.get(e.subskillId) ?? []), e]);
  const out: Record<string, MasteryEstimate> = {};
  for (const [id, items] of [...groups].sort(([a], [b]) => a.localeCompare(b))) out[id] = estimateMastery(items, { ...opts, legacyScore: null });
  return out;
}

/** A delayed review is an answer to a review key first answered >= 3 days earlier. */
export function estimateRetention(evidence: EvidenceItem[], schedule: ReviewState[], now: Date): RetentionEstimate {
  const first = new Map<string, number>();
  let observed = 0, wSum = 0, wCorrect = 0;
  for (const e of [...evidence].sort((a, b) => a.answeredAt.localeCompare(b.answeredAt))) {
    const key = reviewKey(e);
    const t = new Date(e.answeredAt).getTime();
    const f = first.get(key);
    if (f === undefined) { first.set(key, t); continue; }
    if (t - f < DELAYED_REVIEW_MIN_DAYS * DAY_MS) continue;
    const w = recencyWeight(e.answeredAt, now);
    observed++; wSum += w; if (e.correct) wCorrect += w;
  }
  return {
    retentionRate: wSum > 0 ? wCorrect / wSum : null,
    reviewsDue: schedule.filter(r => new Date(r.dueAt).getTime() <= now.getTime()).length,
    reviewsObserved: observed,
  };
}

export type SkillProfileInput = MasteryOptions & {
  skillId: string;
  evidence: EvidenceItem[];
  schedule?: ReviewState[];
  practical?: PracticalEvidence[];
  curriculumCompletion?: number | null;
};

export function buildSkillProfile(input: SkillProfileInput): SkillProfile {
  const { skillId, now } = input;
  const evidence = input.evidence.filter(e => e.skillId === skillId);
  const schedule = (input.schedule ?? []).filter(r => r.skillId === skillId);
  const verified = (input.practical ?? []).filter(p => p.skillId === skillId && p.verified);
  let w = 0, s = 0;
  for (const p of verified) { const x = recencyWeight(p.recordedAt, now); w += x; s += x * p.score; }
  return {
    skillId,
    knowledge: estimateMastery(evidence, input),
    subskills: estimateSubskills(evidence, input),
    retention: estimateRetention(evidence, schedule, now),
    practicalScore: w > 0 ? Math.round(s / w) : null,
    curriculumCompletion: input.curriculumCompletion ?? null,
  };
}
