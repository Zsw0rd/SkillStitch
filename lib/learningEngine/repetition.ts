import { REVIEW_INTERVAL_DAYS } from "./config";
import type { EvidenceItem, ReviewState } from "./types";

const DAY_MS = 86_400_000;

/** D9: objective, else family, else question. */
export function reviewKey(item: Pick<EvidenceItem, "objectiveId" | "familyId" | "questionId">): string {
  return item.objectiveId ?? item.familyId ?? item.questionId;
}

/** Correct advances one interval (first answer starts at 1 day); incorrect resets to step 0. */
export function scheduleAfterAnswer(prev: ReviewState | null, item: EvidenceItem, now: Date): ReviewState {
  const last = REVIEW_INTERVAL_DAYS.length - 1;
  const step = !item.correct ? 0 : prev ? Math.min(prev.step + 1, last) : 0;
  return {
    reviewKey: reviewKey(item),
    skillId: item.skillId,
    step,
    dueAt: new Date(now.getTime() + REVIEW_INTERVAL_DAYS[step] * DAY_MS).toISOString(),
    lastCorrect: item.correct,
  };
}

export function dueReviews(schedule: ReviewState[], now: Date): ReviewState[] {
  return schedule
    .filter(r => new Date(r.dueAt).getTime() <= now.getTime())
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.reviewKey.localeCompare(b.reviewKey));
}
