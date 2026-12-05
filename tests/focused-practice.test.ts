import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createAssessment, gradeAssessment, resumeAssessment } from "../lib/assessments";
import { bindAssessmentDraftOwner, saveAssessmentDraft, type AssessmentDraft, ASSESSMENT_DRAFT_PREFIX } from "../lib/assessmentDrafts";
import { JOB_POSTING_DRAFT_KEY, readJobPostingDraft, storeJobPostingDraft } from "../lib/jobPostingDraft";

process.env.ML_ASSESSMENT_SECRET = "synthetic-focused-practice-test-secret-key";
const owner = "00000000-0000-4000-8000-000000000011";
const other = "00000000-0000-4000-8000-000000000012";
const skill = "00000000-0000-4000-8000-000000000013";
const contextKey = "0".repeat(64);
const assessment = () => createAssessment(owner, [{
  id: "focused-v1-sql-test", prompt: "Which expression counts the matching orders?",
  options: ["COUNT(*)", "COUNT(order_id)", "MAX(order_id)"], difficulty: 2, skill_id: skill,
  skill_name: "SQL Fundamentals", correct_index: 1, explanation: "COUNT(column) skips NULL values.",
  option_feedback: ["Counts the row even when order ID is NULL.", "Correct.", "Returns an identifier."],
  source_url: "https://www.sqlite.org/lang_select.html",
}], { purpose: "practice", difficulty: 2, contextKey, skillId: skill });

test("focused questions seal keys and distractor feedback until grading", () => {
  const session = assessment();
  const restored = resumeAssessment(owner, session.assessment_token, "practice", contextKey);
  assert.deepEqual(restored.questions, session.questions);
  assert.equal(restored.skill_id, skill);
  for (const question of session.questions) {
    assert.ok(!("correct_index" in question) && !("explanation" in question) && !("option_feedback" in question));
  }
  const grade = gradeAssessment(owner, { assessment_token: session.assessment_token,
    answers: [{ question_id: session.questions[0].id, selected_index: 0 }] }, "practice");
  assert.equal(grade.review[0].selected_index, 0);
  assert.equal(grade.review[0].selected_feedback, "Counts the row even when order ID is NULL.");
  assert.ok(!("option_feedback" in grade.review[0]));
  assert.equal(grade.skills[0].skill_id, skill);
});

test("the optional posting and practice drafts stay scoped to their tab owner", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  bindAssessmentDraftOwner(storage, owner);
  const posting = { ownerId: owner, text: "SQL for an internal reporting team", analyzed: true };
  assert.equal(storeJobPostingDraft(storage, posting), true);
  assert.deepEqual(readJobPostingDraft(storage, owner), posting);
  const session = assessment();
  const draft: AssessmentDraft = { version: 1, ownerId: owner, contextKey, purpose: "practice",
    token: session.assessment_token, expiresAt: session.expires_at, index: 0, answers: {} };
  assert.ok(saveAssessmentDraft(storage, "focused-practice", draft));
  assert.ok(saveAssessmentDraft(storage, "practice", draft));
  bindAssessmentDraftOwner(storage, other);
  assert.equal(readJobPostingDraft(storage, other), null);
  for (const key of [JOB_POSTING_DRAFT_KEY, ASSESSMENT_DRAFT_PREFIX + "practice", ASSESSMENT_DRAFT_PREFIX + "focused-practice"]) {
    assert.equal(storage.getItem(key), null);
  }
});
