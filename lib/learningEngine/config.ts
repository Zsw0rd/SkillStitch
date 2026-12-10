import type { AdaptiveConfig, CareerLevel, DailyBlueprint } from "./types";

/** Ability grid: 0.5..5.5 step 0.1 (51 points). */
export const GRID: readonly number[] = Array.from({ length: 51 }, (_, i) => Math.round((0.5 + i * 0.1) * 10) / 10);
export const PRIOR_SD = 1.25;
export const PRIOR_MEAN: Record<CareerLevel, number> = { foundation: 1.5, intermediate: 2.5 };
export const REFERENCE_LEVEL: Record<CareerLevel, number> = { foundation: 2, intermediate: 3 };
export const SLOPE = 1.7;
export const RECENCY_HALF_SCALE_DAYS = 120;
export const RECENCY_FLOOR = 0.2;
export const INDEPENDENCE = { newFamily: 1, sameFamily: 0.5, repeatQuestion: 0.25 } as const;

/** D3 confidence thresholds. */
export const CONFIDENCE = {
  insufficient: { minEffective: 3, minObjectives: 2 },
  moderate: { maxSd: 0.9, minEffective: 6, minObjectives: 3 },
  high: { maxSd: 0.6, minEffective: 12, minObjectives: 5, minSubskills: 3, maxAgeDays: 90 },
} as const;

export const REVIEW_INTERVAL_DAYS: readonly number[] = [1, 3, 7, 14, 30, 60];
export const DELAYED_REVIEW_MIN_DAYS = 3;
export const DAILY_BLUEPRINT: DailyBlueprint = { weakness: 0.4, misunderstood: 0.2, retention: 0.2, challenge: 0.2 };
export const DEFAULT_ADAPTIVE_CONFIG: AdaptiveConfig = { minItems: 12, maxItems: 20, targetUncertainty: 0.45, minCoverage: 4, maxStep: 1 };
