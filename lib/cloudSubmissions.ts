import { createAdminClient } from "./supabase/admin";
import { LearningError } from "./localMl";
import { learningFlags } from "./learningEngine/flags";
import type { gradeAssessment } from "./assessments";
import type { AssessmentEvidence } from "./learningEvidence";

type Grade = ReturnType<typeof gradeAssessment>;
/** A verified grade; `evidence` is optional so callers built before V2 still type-check. */
export type CommitGrade = Omit<Grade, "evidence"> & { evidence?: AssessmentEvidence[] };

/** PostgREST "function not in schema cache" or Postgres undefined_function: v2 is not deployed. */
const commitV2Unavailable = (code: string | undefined) => code === "PGRST202" || code === "42883";

/** A grade must come from gradeAssessment after verifying the current user.
 * Only service_role can call the transactional RPC. No partial-write fallback.
 * With LEARNING_V2_EXPOSURE, the same verified grade is committed through
 * vf_commit_assessment_v2 with server-built evidence (D8).
 */
export async function persistCloudSubmission<T>(
  userId: string,
  grade: CommitGrade,
  answers: { question_id: string; selected_index: number }[],
): Promise<T> {
  let db: ReturnType<typeof createAdminClient>;
  try { db = createAdminClient(); }
  catch { throw new LearningError("Assessment storage is not configured."); }
  // Evidence is never stored inside p_grade (v1 or v2).
  const { evidence, ...verified } = grade;
  const args = {
    p_id: grade.assessmentId,
    p_user_id: userId,
    p_grade: verified,
    p_answers: Object.fromEntries(answers.map(answer => [answer.question_id, answer.selected_index])),
  };
  // D17: adaptive grades (metadata.mode "adaptive") commit only through v2, which keeps the
  // legacy score unchanged. The v1 path would blend percent correct into it, so never use it.
  const adaptive = (grade.metadata as { mode?: unknown }).mode === "adaptive";
  if (adaptive && !evidence?.length) throw new LearningError("Could not confirm your results. Please retry this submission.", 503);
  const useV2 = adaptive || (learningFlags().exposure && Boolean(evidence?.length));
  let { data, error } = useV2
    ? await db.rpc("vf_commit_assessment_v2", { ...args, p_evidence: evidence }).abortSignal(AbortSignal.timeout(15000))
    : await db.rpc("vf_commit_assessment", args).abortSignal(AbortSignal.timeout(15000));
  if (error && useV2 && commitV2Unavailable(error.code)) {
    console.warn("learning_v2_commit_unavailable", { code: error.code });
    if (adaptive) throw new LearningError("Skill checks cannot be saved right now. Your answers are kept; please retry shortly.", 503);
    ({ data, error } = await db.rpc("vf_commit_assessment", args).abortSignal(AbortSignal.timeout(15000)));
  }
  if (error) {
    console.error("Assessment transaction failed", { code: error.code });
    throw new LearningError("Could not confirm your results. Please retry this submission.", 503);
  }
  if (!data || typeof data !== "object") throw new LearningError("Could not confirm assessment storage.");
  return data as T;
}
