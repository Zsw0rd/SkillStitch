import type { PlanDependency, PlanSkill, RankedPlanSkill } from "../learningPlan";
import type { ConfidenceState, MasteryEstimate, PlanInputSkill, PlanLane, PlanRecommendation } from "./types";

export type PlanDependencyRow = { prerequisite_skill_id: string; dependent_skill_id: string };

const importance = (s: PlanInputSkill) => Math.max(0.1, s.importance);
const underLane = (l: PlanLane) => l === "diagnose" || l === "build";

function laneOf(s: PlanInputSkill): PlanLane {
  const k = s.knowledge;
  if (k.confidence === "unassessed" || k.confidence === "insufficient" || k.knowledgeScore === null) return "diagnose";
  const practicalLow = s.practicalScore != null && s.practicalScore < s.target;
  if (k.knowledgeScore < s.target || practicalLow) return "build";
  if (k.confidence === "low") return "confirm";
  return (s.reviewsDue ?? 0) > 0 ? "maintain" : "met";
}

/**
 * Canonical plan (D10). Priority scale: build = gap x importance (x1.5 if it unlocks an under-target dependent,
 * x0.6 if it has an unmet prerequisite). diagnose = 60 x importance, so an unmeasured skill ranks above
 * small gaps (< 60 points at importance 1) but below very large measured gaps. confirm = 10 x importance,
 * maintain = 5 + reviewsDue, met = -1.
 */
export function planLearning(skills: PlanInputSkill[], dependencies: PlanDependencyRow[] = [], _opts: Record<string, never> = {}): PlanRecommendation[] {
  const unique = [...new Map(skills.map(s => [s.id, s])).values()];
  const byId = new Map(unique.map(s => [s.id, s]));
  const lanes = new Map(unique.map(s => [s.id, laneOf(s)]));
  const edges = dependencies.filter(d => d.prerequisite_skill_id !== d.dependent_skill_id && byId.has(d.prerequisite_skill_id) && byId.has(d.dependent_skill_id));

  return unique.map(s => {
    const lane = lanes.get(s.id)!;
    const prerequisiteFor = [...new Set(edges.filter(e => e.prerequisite_skill_id === s.id && underLane(lanes.get(e.dependent_skill_id)!)).map(e => byId.get(e.dependent_skill_id)!.name))].sort();
    const blockedBy = [...new Set(edges.filter(e => e.dependent_skill_id === s.id && underLane(lanes.get(e.prerequisite_skill_id)!)).map(e => byId.get(e.prerequisite_skill_id)!.name))].sort();
    const boost = prerequisiteFor.length ? 1.5 : 1;
    const k = s.knowledge;
    let priority: number;
    let reason: string;
    const weak = s.weakSubskills?.slice(0, 2).map(w => w.name).join(" and ");
    const weakNote = weak ? ` Weakest areas: ${weak}.` : "";
    const supports = prerequisiteFor.length ? ` Supports ${prerequisiteFor.join(", ")}.` : "";
    switch (lane) {
      case "diagnose":
        priority = 60 * importance(s) * boost;
        reason = `Not enough evidence yet to score this skill. A short check will set a starting point.${supports}`;
        break;
      case "build": {
        const gaps = [k.knowledgeScore, s.practicalScore].filter((v): v is number => typeof v === "number").map(v => s.target - v);
        const gap = Math.max(0, ...gaps);
        priority = gap * importance(s) * boost * (blockedBy.length ? 0.6 : 1);
        const practicalOnly = k.knowledgeScore !== null && k.knowledgeScore >= s.target;
        reason = practicalOnly
          ? `Knowledge is at ${k.knowledgeScore}/100 but verified practical work is at ${s.practicalScore}/100, below your ${s.target}/100 target.`
          : `${k.knowledgeScore}/100 against your ${s.target}/100 learning target.`;
        reason += weakNote + supports + (blockedBy.length ? ` Build ${blockedBy.join(", ")} first.` : "");
        break;
      }
      case "confirm":
        priority = 10 * importance(s);
        reason = `Score of ${k.knowledgeScore}/100 meets your target, but the evidence is still limited. A few varied questions will confirm it.`;
        break;
      case "maintain":
        priority = 5 + (s.reviewsDue ?? 0);
        reason = `Target reached. ${s.reviewsDue} review${s.reviewsDue === 1 ? " is" : "s are"} due to keep it fresh.`;
        break;
      default:
        priority = -1;
        reason = "Learning target reached with enough evidence. Revisit through practical work and later reassessment.";
    }
    return { id: s.id, name: s.name, lane, priority, reason, prerequisiteFor, blockedBy };
  }).sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name));
}

/** Lets lib/learningPlan.ts callers migrate: legacy 0-100 score rows -> canonical plan, legacy row shape out. */
export function legacyRankAdapter(rows: PlanSkill[], dependencies: PlanDependency[] = []): RankedPlanSkill[] {
  const byId = new Map(rows.map(r => [r.id, r]));
  const est = (score: number | null): MasteryEstimate => ({
    ability: null, uncertainty: null, knowledgeScore: score, scoreRange: null,
    confidence: (score === null ? "unassessed" : "moderate") as ConfidenceState,
    effectiveEvidence: 0, independentQuestions: 0, distinctObjectives: 0, distinctSubskills: 0, lastEvidenceAt: null, usesLegacyPrior: score !== null,
  });
  const plan = planLearning(rows.map(r => ({ id: r.id, name: r.name, target: r.target, importance: r.importance, knowledge: est(r.score) })), dependencies);
  return plan.map(p => ({ ...byId.get(p.id)!, reason: p.reason, prerequisiteFor: p.prerequisiteFor }));
}
