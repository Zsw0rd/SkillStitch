import { planLearning } from "./learningEngine/plan";
import type { ConfidenceState, MasteryEstimate, PlanRecommendation } from "./learningEngine/types";

export type Category = "Strong" | "Moderate" | "Weak" | "Missing";
export type PlanCategory = Category | "Unassessed";

/** Display band for a measured score. Do not call with an unassessed (null) skill: use planCategory. */
export function categoryFromScore(score: number): Category {
  if (score >= 75) return "Strong";
  if (score >= 50) return "Moderate";
  if (score >= 25) return "Weak";
  return "Missing";
}

/** Like categoryFromScore, but an unassessed skill (null) is "Unassessed", never "Missing". */
export function planCategory(score: number | null): PlanCategory {
  return score === null ? "Unassessed" : categoryFromScore(score);
}

export function categoryRank(c: Category): number {
  if (c === "Missing") return 4;
  if (c === "Weak") return 3;
  if (c === "Moderate") return 2;
  return 0;
}

type LegacyRow = { id: string; name: string; score: number | null; target: number; importance: number };
type LegacyDep = { prerequisite_skill_id: string; dependent_skill_id: string };

/** Legacy 0-100 score -> mastery estimate: null = unassessed, number = moderate-confidence estimate. */
function legacyEstimate(score: number | null): MasteryEstimate {
  return {
    ability: null, uncertainty: null, knowledgeScore: score, scoreRange: null,
    confidence: (score === null ? "unassessed" : "moderate") as ConfidenceState,
    effectiveEvidence: 0, independentQuestions: 0, distinctObjectives: 0, distinctSubskills: 0, lastEvidenceAt: null, usesLegacyPrior: score !== null,
  };
}

/** Canonical plan (planLearning) for legacy score rows. Single entry point used by rankLearningSkills and the roadmap route. */
export function legacyPlan(rows: LegacyRow[], dependencies: LegacyDep[] = []): PlanRecommendation[] {
  return planLearning(rows.map(r => ({ id: r.id, name: r.name, target: r.target, importance: r.importance, knowledge: legacyEstimate(r.score) })), dependencies);
}

/**
 * @deprecated Category-rank priority is gone. This returns the canonical priority (planLearning) for one skill
 * in isolation; a dependencyBonus > 1 applies the prerequisite boost. Prefer legacyPlan over the whole skill set.
 */
export function priorityScore(args: { score: number | null; roleWeight: number; dependencyBonus?: number; target?: number }): number {
  const [plan] = legacyPlan([{ id: "_", name: "_", score: args.score, target: args.target ?? 70, importance: args.roleWeight }]);
  const boost = (args.dependencyBonus ?? 1) > 1 ? 1.5 : 1;
  return Number((plan.priority * boost).toFixed(3));
}
