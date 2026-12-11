# Learning Engine V2: architecture decisions

Each decision records what was chosen and why. Change a decision by adding a
new entry that supersedes it; do not rewrite history.

## D1. Pure engine library, shadow first
`lib/learningEngine/*` holds deterministic, I/O-free functions (mastery,
adaptive selection, spaced repetition, daily blueprint, canonical plan).
Routes load rows and call them. New mastery runs in **shadow mode** next to the
legacy `user_skill_scores` (0.7/0.3 blend) until flags switch the learner view.
Reason: lets old and new scoring be compared on real data without changing
learner-facing numbers or the audited grading RPC.

## D2. Ability model: Bayesian grid posterior over authored difficulty
- Grid θ ∈ [0.5, 5.5], step 0.1. Prior N(μ0, 1.25²) where μ0 = 1.5 (foundation)
  or 2.5 (intermediate), or the inverse-mapped legacy score (weak prior,
  `usesLegacyPrior`). Subskills never inherit legacy priors.
- P(correct | θ, d) = g + (1 − g)·σ(1.7·(θ − d)), g = 1/optionCount (true/false → 0.5).
- Each evidence item's log-likelihood is multiplied by its weight
  w = independence × recency.
  - independence: first answer to a family = 1.0; another question from an
    already-answered family = 0.5; exact question repeat = 0.25.
  - recency: max(0.2, exp(−ageDays / 120)).
- knowledgeScore = round(100·σ(1.7·(θ̄ − ref))) with ref = 2 (foundation) or
  3 (intermediate), i.e. "estimated share of level-appropriate questions you
  would answer". Target 70 ≈ θ̄ = ref + 0.5.
- scoreRange = 10th–90th posterior percentiles mapped the same way.
Reason: cheap (51-point grid), explainable, handles guessing, weights easy items
less than hard ones automatically, and a single correct answer moves the
posterior only slightly. It is **not** IRT calibration: authored difficulty is a
heuristic location. Empirical calibration is deferred until learner data exists.

## D3. Confidence states (question count alone never gives "high")
| State | Rule (all conditions) |
|---|---|
| unassessed | no evidence |
| insufficient | effectiveEvidence < 3 or distinctObjectives < 2 |
| low | otherwise, unless moderate/high applies |
| moderate | sd ≤ 0.9, effectiveEvidence ≥ 6, distinctObjectives ≥ 3 |
| high | sd ≤ 0.6, effectiveEvidence ≥ 12, distinctObjectives ≥ 5, distinctSubskills ≥ 3 when taxonomy mapped, last evidence ≤ 90 days |
`knowledgeScore` is null for unassessed/insufficient; UI shows "Not enough evidence yet" plus range.

## D4. Exposure is recorded when served
`question_exposures` gets one row per served question (service role, at
assessment creation). Answer fields are filled by the commit RPC. Abandoned
sessions therefore still count. Exposure writes are best-effort behind a flag:
a failed exposure insert logs and never blocks an assessment.

## D5. Selection exclusions
Next.js passes `recent_question_ids` (answered or served < 7 days; hard exclude
unless revision slot), `seen_question_ids` (soft penalty 0.5 if < 30 days, 0.2
older) and `seen_family_ids` (soft penalty 0.3) to the ML service. When the
eligible pool is exhausted the service returns fewer questions plus
`coverage: "limited"`; it never pads with unrelated questions.

## D6. Per-skill difficulty, no global min-cap
The old `effective_difficulty = min(requested, min(max level per skill))`
capped every skill by the weakest bank. V2 resolves difficulty per skill and
reports `difficulty_fallbacks` when a level is not available, choosing the
nearest available level (prefer lower on ties) — never relabelling easier items
as advanced. Career level sets the starting point only; it no longer caps
foundation learners at level 2.

## D7. Adaptive skill assessment uses server-side session state
Stateless sealed tokens cannot prevent forking (answer, see next difficulty,
replay the previous token). Adaptive sessions are stored in
`assessment_sessions` (service-only; holds keys) with a step counter updated by
compare-and-swap. The final commit reuses `vf_commit_assessment` through
`vf_commit_assessment_v2`, so ledger idempotency, XP and replay guarantees are
unchanged. Fixed-form daily/practice/course checks keep sealed tokens.

## D8. Commit wrapper, not a rewrite of the grading RPC
`vf_commit_assessment_v2(p_id, p_user_id, p_grade, p_answers, p_evidence)`
checks the ledger first (replay → return prior result, no new evidence), calls
the existing `vf_commit_assessment`, then fills exposure answers and review
schedule rows in the same transaction. The audited v1 function is untouched.

## D9. Spaced repetition per objective
Key = objective_id ?? family_id ?? question_id. Intervals 1, 3, 7, 14, 30, 60
days. Correct → next step; incorrect → step 0 and the next review prefers a
*different* question for the same key. Configurable in `lib/learningEngine/config.ts`.

## D10. One canonical plan algorithm
`planLearning()` replaces both `gapLogic.priorityScore` (category rank) and
`learningPlan.rankLearningSkills` (gap × importance). Lanes:
diagnose (unassessed/insufficient) · build (under target) · confirm (score meets
target but confidence low) · maintain (met, reviews due) · met. Legacy exports
remain as thin wrappers so existing pages keep compiling during rollout.

## D11. Taxonomy lives in versioned JSON with the content catalogue
`ml/data/taxonomy/skills/<topic>.json`, validated by
`ml/taxonomy.py` (unique IDs, references, acyclic prerequisites). Existing
question `objective_id` values (`git-01`, …) are per-question authoring
numbers, not reusable learning objectives, so they are preserved but not
treated as taxonomy objectives. Questions are mapped to subskills in
`ml/data/taxonomy/question-map.json` (embedding nearest-objective with margin
flags; low-margin rows need review).

## D12. Generated content never enters live assessment without verification
Offline pipeline in `ml/content_pipeline/`. Statuses: draft → validated →
blind_solved → reviewed → approved | rejected | needs_review. Provenance tiers:
`human_reviewed`, `machine_verified` (deterministic execution check passed),
`machine_reviewed_provisional` (independent blind solve agreed + review passed,
no deterministic check). Only approved items are eligible, behind
`ML_GENERATED_QUESTIONS=1`. The single available model family means blind
solving uses isolated agent contexts of a different tier; this limitation is
recorded on every item's provenance.

## D13. Feature flags (env, default off)
`LEARNING_V2_EXPOSURE`, `LEARNING_V2_SELECTION`, `LEARNING_V2_MASTERY`
(`shadow` | `on`), `LEARNING_V2_ADAPTIVE`, `LEARNING_V2_PLAN`,
`LEARNING_V2_REPORTS`. Read only through `lib/learningEngine/flags.ts`.

## D14. Authoring objective ids are not evidence diversity (supersedes part of D11)
The ML service returns the bank's `objective_id` as `authoring_objective_id`, and
`objective_id` carries only the taxonomy objective from `question-map.json`.
Otherwise every bank question would count as its own objective and inflate the
D3 diversity rule.

## D15. Review schedule aggregation per commit
When one assessment holds several answers with the same review key, the
database advances that key once, and only if every answer for it was correct.
A new key starts at step 0. TypeScript comparisons must aggregate the same way.

## D16. Adaptive commits use purpose `skill`
`vf_commit_assessment` v1 accepts only daily, practice, course and skill. Adaptive
sessions commit as `skill` with one skill; their exposure rows keep purpose
`adaptive`. Session lifetime is capped at 7 days because ledger replay
protection is purged after 7 days.

## D17. Adaptive checks do not move the legacy score
Adaptive selection targets items near the learner's ability, so percent correct
converges to about 60% for everyone. Feeding it into the legacy 0.7/0.3 blend would
pull strong learners down and weak learners up. Adaptive grades carry
`metadata.mode = "adaptive"` (purpose `skill`). `vf_commit_assessment_v2`
restores `user_skill_scores` and roadmap progress after v1 and patches the
ledger result. The V2 estimate is the result of record for adaptive checks. The
v1 fallback is never used for adaptive grades. GET restore never commits.

## D18. Only reviewed question mappings are served (supersedes part of D14)
The 2026-12-10 sign-off review of `question-map.json` found 58% of a 260-row
stratified sample mapped to the wrong objective. That included 28% of rows the
margin flag had not marked for review. A wrong mapping credits evidence to, and
schedules review for, the wrong subskill. The ML service therefore serves
`objective_id`/`subskill_id` only from `question-map-reviewed.json`: the reviewed
rows, with corrections applied, where `null` means no objective fits. Every other bank
question is skill-level evidence only. Generated items keep their authored
objectives. `ML_QUESTION_MAP_UNREVIEWED=1` restores the raw map for offline
evaluation only. To widen coverage, re-map with a method that allows "no fit",
then re-sample. Use the reviewed rows as the labelled evaluation set.

## D19. Generated difficulty must sit inside the objective's level range
`finalize` and `check-drafts` flag `difficulty_outside_objective_levels` when a
draft's difficulty is outside its taxonomy objective's `levels`. The flag forces
`needs_review`. Reviewers caught this by hand in the first revision round.

## D20. Confident model labels are served below reviewed rows (extends D18)
`question-map-labelled.json` holds blind model labels for every unreviewed
bank question. The service serves a label only when its confidence is ≥ 0.8 and
the question has no reviewed row. A reviewed `null` ("no fit") blocks any label.
In the pilot, labels at that threshold agreed with the review 99% of the time.
In a 50-row spot-check, 49 were correct. Lower-confidence and "no fit" questions
stay skill-level evidence. New bank questions are labelled with the same brief
(`merge-labels`) before they count at objective level.
