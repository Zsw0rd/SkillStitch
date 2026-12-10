# Adaptive skill checks (LE-C5)

Question-by-question skill assessment with server-side state (D7). Code:
`lib/adaptiveSession.ts`, `app/api/assessments/adaptive/{start,answer,restore}`,
page `/skill-check/<skillId>` (not linked from navigation yet), ML `POST /assessment/pool`.

## Flags
On only when `LEARNING_V2_ADAPTIVE` **and** `LEARNING_V2_EXPOSURE` are on (D13). Otherwise
routes and the page return 404. Demo sessions always get 404. All three routes reject a
cross-origin `Origin` (`sameOrigin`, as other mutating learner routes do).

## Flow
1. **start** `POST {skill_id}`: auth, skill must be in the learner's context skills,
   `operationBudget("assessment")`, and the same entitlement gate as a fixed skill check
   (`careerAssessmentDifficulty` → `isProAssessment("skill")` → `requireProAccess`).
   Free learners get pools capped at level 2, the fixed check's range. StitchUp unlocks levels 1-5.
   Prior: the learner's V2 estimate for the skill (evidence plus legacy weak prior,
   sd clamped to 0.5–1.25) unless unassessed, else `PRIOR_MEAN[level]`, sd 1.25.
   ML returns ≤48 eligible questions with keys, balanced by level then subskill. The pool is
   shuffled with a seed from the session id and stored in `assessment_sessions`
   (service role, expires in 2h). One exposure row (purpose `adaptive`) per served question.
2. **answer** `POST {session_id, step, question_id, selected_index}`: the row is loaded by id
   **and** user id. It must be active and unexpired, `step` must equal `row.step`, and
   `question_id` must be the current question. Grading uses the stored key. The next decision is
   `nextAdaptiveQuestion` (`DEFAULT_ADAPTIVE_CONFIG`: min 12, max 20, sd ≤ 0.45 with coverage,
   at most ±1 level a step). The state is persisted with `vf_advance_assessment_session`
   compare-and-swap. A lost CAS returns 409 and nothing is graded again. Per-step correctness is never returned.
3. **done**: the grade has the same shape as `gradeAssessment` (`assessmentId` = session id,
   purpose `skill`, `mode: "adaptive"`, one skill, difficulty = rounded mean served level). It is
   committed through `persistCloudSubmission`, v2 only. D17: v2 leaves the legacy score unchanged,
   and a missing v2 returns 503 instead of falling back to v1. The response carries
   the commit result, the review with explanations, the stop reason, `limited_coverage`,
   fallbacks, and an ability summary from `estimateMastery` over **this check only**.
4. **restore** `GET ?session_id=` is read-only. Active → current public question and progress;
   completed → stored ledger result; all answered but commit pending → `{status: "pending_commit"}`;
   expired → 410. **finalize** `POST answer {session_id, finalize: true}` performs the pending
   commit idempotently. The UI shows the "this check only" estimate as the result, not percent correct.

## Invariants (tests/adaptive-session.test.ts)
- Public payloads are allow-listed (`id, prompt, options, skill_id, skill_name, difficulty,
  source_url`). Keys, explanations, feedback and authoring ids never leave the server before the end.
- Another learner's session id → 404; non-current question or replayed step → 409, with no
  second grading; concurrent double submit → exactly one CAS wins; expired → 410.
- Retrying the final answer: a completed session returns the ledger result. A finished but
  uncommitted session commits idempotently, but only through a POST. GET restore never commits.
  The first stored answer always wins.
- Final grade satisfies the v1 RPC rules: purpose skill, one skill, 1 ≤ total ≤ 20,
  score = round(correct/total·100), skill totals match, review ids match evidence.
- The commit re-checks entitlement like the v1 submit route when difficulty ≥ 3.

## Limits
- v1 cap of 20 items. Pool ≥ 6 unseen questions, or start returns 422.
- Difficulty is **authored, not calibrated** (D2). The ability estimate is a transparent
  heuristic, not a psychometric scale.
- Percent correct is not comparable to fixed-form scores (adaptive selection pushes it toward the
  middle). D17 therefore keeps `user_skill_scores` unchanged for adaptive commits; V2 mastery
  uses exposure evidence. The result's `passed` and `score` are informational only.
- A finished session can still commit for up to 6 days, inside the 7-day ledger retention (D16).
  Completed sessions never call the commit RPC again.
