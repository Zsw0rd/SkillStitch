// Daily blueprint (LE-B6, DECISIONS D5/D9). Pure: turns the learner's recent misses, due reviews
// and plan lanes into the ML service `slots`. Flag gating is the caller's job via `enabled`.
import { planDailyBlueprint } from "./learningEngine/daily";
import type { DailySlotKind, PlanLane, PlanRecommendation } from "./learningEngine/types";
import { taxonomyIndex, type LearningProfileResult } from "./learningProfile";
import type { LearningSkill } from "./localMl";

export const DAILY_LENGTH_DEFAULT = 10;
export const DAILY_LENGTH_V2_DEFAULT = 12;
const MAX_SKILL_IDS = 40;
const MAX_OBJECTIVE_IDS = 200;
const WEAKNESS_SKILLS = 3;

export type DailySlot = { kind: DailySlotKind; count: number; skill_ids?: string[]; objective_ids?: string[]; difficulty_delta: -1 | 0 | 1 };
import type { DueReview, RecentMiss } from "./learningEvidence";
export type { DueReview, RecentMiss };

/** 10 as today; with the selection flag on, LEARNING_V2_DAILY_LENGTH clamped to 10..15 (default 12). */
export function dailyLength(selectionOn: boolean, env: Record<string, string | undefined> = process.env): number {
  if (!selectionOn) return DAILY_LENGTH_DEFAULT;
  const n = Number.parseInt(env.LEARNING_V2_DAILY_LENGTH ?? "", 10);
  return Number.isFinite(n) ? Math.min(15, Math.max(10, n)) : DAILY_LENGTH_V2_DEFAULT;
}

const taxonomyObjectives = new Set(Object.values(taxonomyIndex.topics).flatMap(t => t.subskills.flatMap(s => s.objectives.map(o => o.id))));

type Ranked = { id: string; lane: PlanLane; priority: number };

function lanesFromScores(skills: LearningSkill[]): Ranked[] {
  return skills.map(s => {
    if (s.score === null) return { id: s.id, lane: "diagnose" as const, priority: 60 * s.importance };
    const gap = s.target - s.score;
    return gap > 0 ? { id: s.id, lane: "build" as const, priority: gap * s.importance } : { id: s.id, lane: "met" as const, priority: -1 };
  });
}

export type BuildDailySlotsInput = {
  enabled: boolean;
  skills: LearningSkill[];
  /** Canonical plan output; when absent, lanes come from legacy scores. */
  recommendations?: Pick<PlanRecommendation, "id" | "lane" | "priority">[];
  misses?: RecentMiss[];
  dueReviews?: DueReview[];
  length: number;
  isObjective?: (key: string) => boolean;
};
/**
 * Lanes from the V2 mastery profile, for LEARNING_V2_MASTERY=on only (shadow must not change
 * what learners are served). Undefined when the profile is unavailable or has no plan, so
 * buildDailySlots falls back to legacy-score lanes.
 */
export function profileRecommendations(profile: LearningProfileResult | null): Pick<PlanRecommendation, "id" | "lane" | "priority">[] | undefined {
  if (!profile?.available) return undefined;
  const recs = profile.skills.flatMap(s => s.plan ? [{ id: s.skillId, lane: s.plan.lane, priority: s.plan.priority }] : []);
  return recs.length ? recs : undefined;
}

export type DailySlotsResult = { slots: DailySlot[]; blueprint: Record<DailySlotKind, number>; shortfall: number };

export function buildDailySlots(input: BuildDailySlotsInput): DailySlotsResult | null {
  if (!input.enabled || input.length < 1) return null;
  const isObjective = input.isObjective ?? ((key: string) => taxonomyObjectives.has(key));
  const known = new Set(input.skills.map(s => s.id));
  const ranked = (input.recommendations?.length ? input.recommendations.map(r => ({ id: r.id, lane: r.lane, priority: r.priority })) : lanesFromScores(input.skills))
    .filter(r => known.has(r.id))
    .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  const build = ranked.filter(r => r.lane === "build");
  const weakness = (build.length ? build : ranked.filter(r => r.lane === "diagnose")).slice(0, WEAKNESS_SKILLS).map(r => r.id);
  const confirmed = ranked.filter(r => r.lane === "confirm" || r.lane === "met" || r.lane === "maintain").map(r => r.id);
  const challenge = confirmed.length ? confirmed.slice(0, WEAKNESS_SKILLS) : weakness.slice(0, 1);

  // Misunderstood: missed objectives, most recent first. Retention: due objective keys not already covered.
  const missed = [...new Set([...(input.misses ?? [])].sort((a, b) => b.lastMissAt.localeCompare(a.lastMissAt)).map(m => m.objectiveId).filter(isObjective))].slice(0, MAX_OBJECTIVE_IDS);
  const missedSet = new Set(missed);
  const due = (input.dueReviews ?? []).filter(r => isObjective(r.reviewKey) && !missedSet.has(r.reviewKey)).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const dueKeys = [...new Set(due.map(r => r.reviewKey))].slice(0, MAX_OBJECTIVE_IDS);

  const available: Record<DailySlotKind, number> = {
    weakness: weakness.length ? input.length : 0,
    challenge: challenge.length ? input.length : 0,
    misunderstood: missed.length,
    retention: dueKeys.length,
  };
  const { blueprint, shortfall } = planDailyBlueprint(input.length, available);
  const skillsOf = (rows: { skillId: string | null }[]) => [...new Set(rows.map(r => r.skillId).filter((id): id is string => !!id && known.has(id)))].slice(0, MAX_SKILL_IDS);
  const slots: DailySlot[] = [];
  if (blueprint.weakness) slots.push({ kind: "weakness", count: blueprint.weakness, skill_ids: weakness, difficulty_delta: 0 });
  if (blueprint.misunderstood) {
    const ids = skillsOf((input.misses ?? []).filter(m => missedSet.has(m.objectiveId)));
    slots.push({ kind: "misunderstood", count: blueprint.misunderstood, objective_ids: missed, ...(ids.length ? { skill_ids: ids } : {}), difficulty_delta: 0 });
  }
  if (blueprint.retention) {
    const ids = skillsOf(due);
    slots.push({ kind: "retention", count: blueprint.retention, objective_ids: dueKeys, ...(ids.length ? { skill_ids: ids } : {}), difficulty_delta: 0 });
  }
  if (blueprint.challenge) slots.push({ kind: "challenge", count: blueprint.challenge, skill_ids: challenge, difficulty_delta: 1 });
  return { slots, blueprint, shortfall };
}
