/** Contract for the deterministic learning planner. Pure data; no I/O. */

export type IsoDate = string; // YYYY-MM-DD in the learner's timezone

export type PlannerSkill = {
  id: string;
  name: string;
  /** 0-100, or null when there is no assessment evidence (unknown, not low). */
  score: number | null;
  target: number;
  /** Role weight, typically 0.5-1.5. */
  importance: number;
  /** Quiz-assessable skills can receive "assess" tasks; review-mode skills cannot. */
  assessable: boolean;
  /** Most recent assessment evidence for this skill, if any. */
  lastAssessedOn: IsoDate | null;
};

export type PlannerDependency = { prerequisite_skill_id: string; dependent_skill_id: string };

export type PlannerResource = {
  id: string;
  skillId: string;
  title: string;
  url: string | null;
  /** Estimated minutes for the whole resource; null when unknown. */
  minutes: number | null;
  completed: boolean;
  sortOrder: number;
};

export type PlannerAvailability = {
  /** Index 0 = Monday ... 6 = Sunday. Each 0-480. */
  minutesByWeekday: [number, number, number, number, number, number, number];
  /** Longest single task, 10-180. */
  maxSessionMinutes: number;
  /** Dates with no study time (temporary constraints). */
  blackoutDates: IsoDate[];
};

export type PlannerTaskKind = "assess" | "learn" | "practice" | "review";

export type ExistingTask = {
  id: string;
  kind: PlannerTaskKind;
  skillId: string;
  resourceId: string | null;
  scheduledDate: IsoDate;
  minutes: number;
  status: "pending" | "done" | "skipped" | "missed" | "cancelled";
  rescheduleCount: number;
};

export type PlannerWeights = {
  /** Gap points used when score is unknown (evidence gathering comes first anyway). */
  unknownGap: number;
  /** Multiplier for a skill that is a prerequisite of an under-target dependent. */
  prerequisiteBoost: number;
  /** Multiplier when a goal deadline is within `deadlineUrgencyDays`. */
  deadlineBoost: number;
  deadlineUrgencyDays: number;
  /** Days after which an assessment is considered stale and re-assessment is suggested. */
  staleAssessmentDays: number;
  /** Days after which an at-target skill gets a light review task. */
  reviewIntervalDays: number;
  /** Maximum times a missed task is carried forward before it is dropped. */
  maxReschedules: number;
  maxTasksPerDay: number;
  /** Number of top skills interleaved within a week. */
  focusSkills: number;
  /** Default minutes for tasks without a resource estimate. */
  defaultTaskMinutes: number;
  assessMinutes: number;
  reviewMinutes: number;
};

export type PlannerInput = {
  today: IsoDate;
  horizonDays: number; // 1-14
  level: "foundation" | "intermediate";
  goalDeadline: IsoDate | null;
  skills: PlannerSkill[];
  dependencies: PlannerDependency[];
  resources: PlannerResource[];
  availability: PlannerAvailability;
  existingTasks: ExistingTask[];
  weights?: Partial<PlannerWeights>;
};

export type PlannedTask = {
  /** Stable within a plan: `${kind}:${skillId}:${resourceId ?? "-"}:${scheduledDate}`. */
  key: string;
  kind: PlannerTaskKind;
  skillId: string;
  skillName: string;
  resourceId: string | null;
  title: string;
  scheduledDate: IsoDate;
  minutes: number;
  /** Higher = more important; deterministic. */
  priority: number;
  /** One short human-readable explanation. */
  reason: string;
  /** Present when the task carries forward an earlier missed task. */
  carriedFromTaskId: string | null;
  rescheduleCount: number;
};

export type PlanOutput = {
  tasks: PlannedTask[];
  /** Existing task ids that should be marked missed (past, pending) and not carried forward. */
  droppedTaskIds: string[];
  /** Existing task ids that were carried forward (their replacements reference them). */
  carriedTaskIds: string[];
  summary: {
    totalMinutes: number;
    capacityMinutes: number;
    focusSkillIds: string[];
    unknownSkillIds: string[];
    notes: string[];
  };
};
