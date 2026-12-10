import { legacyPlan, planCategory, type PlanCategory } from "./gapLogic";
import { roadmapProgress } from "./roadmapProgress";

export type PlanSkill = {
  id: string;
  name: string;
  score: number | null;
  target: number;
  importance: number;
};
export type PlanDependency = { prerequisite_skill_id: string; dependent_skill_id: string };
export type RankedPlanSkill = PlanSkill & { reason: string; prerequisiteFor: string[] };

/**
 * Canonical ordering (DECISIONS D3/D10): delegates to planLearning via the legacy-score adapter.
 * null score = unassessed (diagnose lane); numeric score = moderate-confidence estimate.
 */
export function rankLearningSkills(skills: PlanSkill[], dependencies: PlanDependency[] = []): RankedPlanSkill[] {
  const byId = new Map(skills.map(s => [s.id, s]));
  return legacyPlan(skills, dependencies).map(p => ({ ...byId.get(p.id)!, reason: p.reason, prerequisiteFor: p.prerequisiteFor }));
}

export type RoadmapRowInput = { id: string; score: number | null; importance?: number | null; name?: string; target?: number | null };
export type RoadmapRow = { user_id: string; role_id: string; skill_id: string; category: PlanCategory; priority: number; progress: number; status: string; updated_at: string };

/** Pure row builder for user_roadmap, shared with app/api/roadmap/generate. One planLearning call over all skills. */
export function buildRoadmapRows(
  userId: string, roleId: string, skills: RoadmapRowInput[], dependencies: PlanDependency[],
  resources: { skill_id: string; completed: boolean; url?: string | null }[], statuses: Map<string, string>, now = new Date().toISOString(),
): RoadmapRow[] {
  const ranked = legacyPlan(skills.map(s => ({ id: s.id, name: s.name ?? s.id, score: s.score, target: s.target ?? 70, importance: s.importance ?? 0.8 })), dependencies);
  const priority = new Map(ranked.map(p => [p.id, p.priority]));
  return skills.map(skill => ({
    user_id: userId, role_id: roleId, skill_id: skill.id,
    category: planCategory(skill.score),
    priority: Number((priority.get(skill.id) ?? 0).toFixed(3)),
    progress: roadmapProgress(skill.score ?? 0, resources.filter(r => r.skill_id === skill.id)),
    status: statuses.get(skill.id) || "todo", updated_at: now,
  }));
}

export type WeeklyAction = { key: string; title: string; description: string; href: string; action: string };

export function weeklyLearningRoute(skills: RankedPlanSkill[], dailyDone: boolean): WeeklyAction[] {
  const next = skills[0];
  if (!next) return [{ key: "direction", title: "Choose a learning direction", description: "Pick a career profile or build a personal goal from supported focus skills.", href: "/careers", action: "Explore careers" }];
  const branch = `/roadmap?skill=${encodeURIComponent(next.id)}#learning-map`;
  return [
    { key: "baseline", title: dailyDone ? "Review and practice" : skills.some(skill => skill.score !== null) ? "Check what you remember" : "Find your starting point", description: dailyDone ? "Your daily check is complete. Practice the areas that need attention." : `Start a short knowledge check. ${next.name} is a useful area to examine.`, href: dailyDone ? "/practice-test" : "/daily-test", action: dailyDone ? "Open practice lab" : "Take daily check" },
    { key: "learn", title: `Build ${next.name}`, description: next.reason, href: branch, action: "Open this branch" },
    { key: "build", title: "Complete a practical activity", description: "Save a draft, check your work against the rubric, and choose whether to share it for mentor feedback.", href: "/practical", action: "Open practical studio" },
  ];
}
