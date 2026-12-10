import taxonomyIndexJson from "./generated/taxonomy-index.json";
import { careerSkillForName } from "./careerCatalog";
import {
  buildSkillProfile, planLearning,
  type AssessmentPurpose, type CareerLevel, type ConfidenceState, type DifficultyLevel,
  type EvidenceItem, type MasteryEstimate, type PlanInputSkill, type PlanLane, type ReviewState,
} from "./learningEngine";

export type TaxonomyIndex = {
  version: string;
  topics: Record<string, { subskills: { id: string; name: string; levels: number[]; objectives: { id: string; statement: string }[] }[] }>;
};
export const taxonomyIndex = taxonomyIndexJson as unknown as TaxonomyIndex;

export type ProfileContext = {
  level: CareerLevel;
  skills: { id: string; name: string; score: number | null; target: number; importance: number }[];
};

export type SkillSummary = {
  skillId: string;
  name: string;
  target: number;
  legacyScore: number | null;
  knowledge: {
    confidence: ConfidenceState; knowledgeScore: number | null; scoreRange: [number, number] | null;
    effectiveEvidence: number; independentQuestions: number; distinctObjectives: number; usesLegacyPrior: boolean;
  };
  subskills: { id: string; name: string; confidence: ConfidenceState; knowledgeScore: number | null; scoreRange: [number, number] | null }[];
  retention: { retentionRate: number | null; reviewsDue: number; reviewsObserved: number };
  plan: { lane: PlanLane; priority: number; reason: string } | null;
};
export type LearningProfileResult = { available: false } | { available: true; version: string; skills: SkillSummary[] };

/** Minimal structural view of the Supabase client so tests can pass a fake. */
type Query = PromiseLike<{ data: unknown[] | null; error: unknown }> & Record<string, any>;
export type ProfileClient = { from(table: string): { select(columns: string): Query } };

const PURPOSES: readonly string[] = ["daily", "practice", "skill", "course", "adaptive"];
const DEFAULT_OPTION_COUNT = 4; // option count is not stored on exposures

export type ExposureRow = {
  question_id: string; question_version: number | null; family_id: string | null; skill_id: string | null;
  subskill_id: string | null; objective_id: string | null; difficulty: number | null; purpose: string;
  answered_at: string | null; is_correct: boolean | null;
};

export function exposureToEvidence(row: ExposureRow): EvidenceItem | null {
  if (!row.answered_at || row.is_correct === null || row.is_correct === undefined || !row.skill_id) return null;
  const difficulty = Math.round(Number(row.difficulty));
  if (!(difficulty >= 1 && difficulty <= 5)) return null;
  return {
    questionId: row.question_id,
    questionVersion: row.question_version ?? 1,
    familyId: row.family_id || row.question_id,
    skillId: row.skill_id,
    subskillId: row.subskill_id,
    objectiveId: row.objective_id,
    difficulty: difficulty as DifficultyLevel,
    optionCount: DEFAULT_OPTION_COUNT,
    correct: row.is_correct,
    answeredAt: row.answered_at,
    purpose: (PURPOSES.includes(row.purpose) ? row.purpose : "practice") as AssessmentPurpose,
  };
}

type ScheduleRow = { review_key: string; skill_id: string | null; step: number; due_at: string; last_correct: boolean };
export const scheduleToReviewState = (row: ScheduleRow): ReviewState | null =>
  row.skill_id ? { reviewKey: row.review_key, skillId: row.skill_id, step: row.step, dueAt: row.due_at, lastCorrect: row.last_correct } : null;

export function subskillNames(topic: string | null | undefined, index: TaxonomyIndex = taxonomyIndex): Map<string, string> {
  return new Map((topic ? index.topics[topic]?.subskills ?? [] : []).map(s => [s.id, s.name]));
}

const summarize = (e: MasteryEstimate) => ({ confidence: e.confidence, knowledgeScore: e.knowledgeScore, scoreRange: e.scoreRange });

export function buildLearningProfile(
  context: ProfileContext, exposures: ExposureRow[], schedule: ScheduleRow[], now: Date,
  dependencies: { prerequisite_skill_id: string; dependent_skill_id: string }[] = [], index: TaxonomyIndex = taxonomyIndex,
): { version: string; skills: SkillSummary[] } {
  const evidence = exposures.map(exposureToEvidence).filter((e): e is EvidenceItem => e !== null);
  const reviews = schedule.map(scheduleToReviewState).filter((r): r is ReviewState => r !== null);
  const built = context.skills.map(skill => {
    const topic = careerSkillForName(skill.name)?.topic ?? null;
    const profile = buildSkillProfile({
      skillId: skill.id, evidence, schedule: reviews, now, careerLevel: context.level,
      legacyScore: skill.score, taxonomyMapped: !!(topic && index.topics[topic]),
    });
    return { skill, profile, names: subskillNames(topic, index) };
  });
  const plan = planLearning(built.map<PlanInputSkill>(({ skill, profile }) => ({
    id: skill.id, name: skill.name, target: skill.target, importance: skill.importance,
    knowledge: profile.knowledge, reviewsDue: profile.retention.reviewsDue,
  })), dependencies);
  const planById = new Map(plan.map(p => [p.id, p]));
  return {
    version: index.version,
    skills: built.map(({ skill, profile, names }) => {
      const k = profile.knowledge;
      const rec = planById.get(skill.id);
      return {
        skillId: skill.id, name: skill.name, target: skill.target, legacyScore: skill.score,
        knowledge: { ...summarize(k), effectiveEvidence: Math.round(k.effectiveEvidence * 10) / 10, independentQuestions: k.independentQuestions, distinctObjectives: k.distinctObjectives, usesLegacyPrior: k.usesLegacyPrior },
        subskills: Object.entries(profile.subskills).map(([id, e]) => ({ id, name: names.get(id) ?? id, ...summarize(e) })),
        retention: profile.retention,
        plan: rec ? { lane: rec.lane, priority: rec.priority, reason: rec.reason } : null,
      };
    }),
  };
}

export async function loadLearningProfile(client: ProfileClient, userId: string, context: ProfileContext, now: Date = new Date()): Promise<LearningProfileResult> {
  try {
    const [exposures, schedule, deps] = await Promise.all([
      client.from("question_exposures")
        .select("question_id, question_version, family_id, skill_id, subskill_id, objective_id, difficulty, purpose, answered_at, is_correct")
        .eq("user_id", userId).not("answered_at", "is", null).order("answered_at", { ascending: false }).limit(3000),
      client.from("user_review_schedule").select("review_key, skill_id, step, due_at, last_correct").eq("user_id", userId),
      client.from("skill_dependencies").select("prerequisite_skill_id, dependent_skill_id"),
    ]);
    if (exposures.error || schedule.error) return { available: false };
    const profile = buildLearningProfile(
      context, (exposures.data ?? []) as ExposureRow[], (schedule.data ?? []) as ScheduleRow[], now,
      deps.error ? [] : ((deps.data ?? []) as { prerequisite_skill_id: string; dependent_skill_id: string }[]),
    );
    return { available: true, ...profile };
  } catch {
    return { available: false };
  }
}
