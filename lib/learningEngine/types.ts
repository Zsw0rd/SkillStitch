/**
 * Learning Intelligence Engine V2: shared contracts.
 *
 * Every module in lib/learningEngine is pure and deterministic (no I/O, no
 * LLM calls, no Date.now() without an injected clock) so the same functions
 * run in routes, tests, shadow comparisons and offline reports.
 *
 * Difficulty is AUTHORED (1-5), not empirically calibrated. Ability estimates
 * use authored difficulty as an item location for a transparent heuristic;
 * nothing here is a validated psychometric scale. See
 * docs/learning-engine-v2/DECISIONS.md.
 */

export type DifficultyLevel = 1 | 2 | 3 | 4 | 5;
export type CareerLevel = "foundation" | "intermediate";
export type AssessmentPurpose = "daily" | "practice" | "skill" | "course" | "adaptive";

/** One answered question. Derived from question_exposures rows with answered_at set. */
export type EvidenceItem = {
  questionId: string;
  questionVersion: number;
  /** Variants of one underlying item share a family. Defaults to questionId. */
  familyId: string;
  skillId: string;
  subskillId: string | null;
  objectiveId: string | null;
  difficulty: DifficultyLevel;
  /** Number of answer options; sets the guessing floor (1/optionCount). */
  optionCount: number;
  correct: boolean;
  answeredAt: string; // ISO timestamp
  purpose: AssessmentPurpose;
};

/** A served-but-possibly-unanswered question. Abandoned sessions still count as exposure. */
export type ExposureRecord = {
  questionId: string;
  familyId: string;
  objectiveId: string | null;
  skillId: string;
  servedAt: string;
  answeredAt: string | null;
  correct: boolean | null;
};

export type ConfidenceState = "unassessed" | "insufficient" | "low" | "moderate" | "high";

export type MasteryEstimate = {
  /** Posterior mean ability on the authored 1-5 difficulty scale (0.5-5.5 grid). Null when unassessed. */
  ability: number | null;
  /** Posterior standard deviation of ability. */
  uncertainty: number | null;
  /**
   * Estimated % of reference-level questions answered correctly (0-100), where the
   * reference level comes from the career level. Null unless confidence >= "low":
   * never display a precise number for insufficient evidence.
   */
  knowledgeScore: number | null;
  /** 80% credible interval of knowledgeScore, always available once assessed. */
  scoreRange: [number, number] | null;
  confidence: ConfidenceState;
  /** Sum of independence x recency weights (not a raw question count). */
  effectiveEvidence: number;
  independentQuestions: number;
  distinctObjectives: number;
  distinctSubskills: number;
  lastEvidenceAt: string | null;
  /** True when a legacy user_skill_scores value contributed a weak prior. */
  usesLegacyPrior: boolean;
};

export type RetentionEstimate = {
  /** Recency-weighted share of correct delayed reviews (>= 3 days after first exposure). */
  retentionRate: number | null;
  reviewsDue: number;
  reviewsObserved: number;
};

export type PracticalEvidence = {
  skillId: string;
  objectiveIds: string[];
  /** Deterministically checked (SQL run, spreadsheet formula, test cases). Unverified work never counts. */
  verified: boolean;
  score: number; // 0-100
  recordedAt: string;
};

export type SkillProfile = {
  skillId: string;
  knowledge: MasteryEstimate;
  subskills: Record<string, MasteryEstimate>;
  retention: RetentionEstimate;
  /** Verified practical evidence only; null when none. */
  practicalScore: number | null;
  /** Share of assessed (non-guide) resources completed, 0-100. Separate from knowledge. */
  curriculumCompletion: number | null;
};

/** Spaced-repetition state, keyed by objective (or family when no objective). */
export type ReviewState = {
  reviewKey: string;
  skillId: string;
  step: number; // index into REVIEW_INTERVAL_DAYS
  dueAt: string;
  lastCorrect: boolean;
};

export type PlanLane = "diagnose" | "build" | "confirm" | "maintain" | "met";

export type PlanInputSkill = {
  id: string;
  name: string;
  /** Learning target on the 0-100 knowledge scale (role_skills.target). */
  target: number;
  importance: number;
  knowledge: MasteryEstimate;
  /** Optional: weakest subskills (lowest ability, confidence >= low) for explanations. */
  weakSubskills?: { id: string; name: string }[];
  reviewsDue?: number;
  /** Verified practical score below target is a weakness too. */
  practicalScore?: number | null;
};

export type PlanRecommendation = {
  id: string;
  name: string;
  lane: PlanLane;
  priority: number;
  reason: string;
  prerequisiteFor: string[];
  blockedBy: string[];
};

export type CandidateQuestion = {
  id: string;
  version: number;
  familyId: string;
  skillId: string;
  subskillId: string | null;
  objectiveId: string | null;
  difficulty: DifficultyLevel;
  optionCount: number;
};

export type DailySlotKind = "weakness" | "misunderstood" | "retention" | "challenge";
export type DailyBlueprint = Record<DailySlotKind, number>;

export type AdaptiveConfig = {
  minItems: number;
  maxItems: number;
  /** Stop early once posterior sd falls below this and coverage is met. */
  targetUncertainty: number;
  /** Minimum distinct subskills (or objectives when no taxonomy) before stopping. */
  minCoverage: number;
  /** Maximum change in served difficulty between consecutive questions. */
  maxStep: number;
};

export type AdaptiveStep = {
  questionId: string;
  difficulty: DifficultyLevel;
  subskillId: string | null;
  objectiveId: string | null;
  correct: boolean;
};

export type AdaptiveDecision =
  | { done: false; targetDifficulty: DifficultyLevel; subskillId: string | null; question: CandidateQuestion; fallback: string | null }
  | { done: true; reason: "precision_reached" | "max_items" | "pool_exhausted"; limitedCoverage: boolean };
