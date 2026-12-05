import type { PracticalReview, PracticalSubmission } from "./practical";

export const PASSPORT_ASSESSMENT_LIMIT = 25;
export const PASSPORT_PRACTICAL_LIMIT = 25;
export const PASSPORT_STATUS = "Learning evidence. No accredited qualification or independent verification.";

type SubmissionEvidence = Pick<PracticalSubmission, "id" | "brief" | "revision" | "submitted_at" | "withdrawn_at"> &
  Partial<Pick<PracticalSubmission, "content" | "links">>;
type ReviewEvidence = Pick<PracticalReview, "submission_id" | "verdict" | "criteria" | "created_at">;

export function passportPracticalEvidence(
  submissions: SubmissionEvidence[],
  reviews: ReviewEvidence[],
  includeWork = false,
) {
  const bySubmission = new Map(reviews.map(review => [review.submission_id, review]));
  return submissions
    .filter(submission => !submission.withdrawn_at)
    .slice(0, PASSPORT_PRACTICAL_LIMIT)
    .map(submission => {
      const review = bySubmission.get(submission.id);
      const brief = submission.brief;
      const judgements = new Map(review?.criteria.map(result => [result.criterion, result.judgement]));
      return {
        id: submission.id,
        title: brief.title,
        career: brief.role_name,
        level: brief.level,
        briefVersion: brief.version,
        deliverable: brief.deliverable,
        revision: submission.revision,
        submittedAt: submission.submitted_at,
        review: review ? { verdict: review.verdict, reviewedAt: review.created_at } : null,
        rubric: brief.rubric.map((criterion, index) => ({
          criterion,
          judgement: judgements.get(index) ?? null,
        })),
        ...(includeWork ? { work: { description: submission.content, links: submission.links } } : {}),
      };
    });
}
