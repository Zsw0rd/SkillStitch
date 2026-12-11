# Learning Engine V2: data contracts

Workers must not change these shapes without an orchestrator decision in
DECISIONS.md. TypeScript types: `lib/learningEngine/types.ts`.

## 1. Taxonomy file: `ml/data/taxonomy/skills/<topic>.json`
`<topic>` is a key of `ml/data/careers/catalogue.json` → `topics` (55 keys).
```json
{
  "version": "2026.12-taxonomy-1",
  "topic": "python",
  "status": "machine_reviewed",          // machine_drafted | machine_reviewed | human_reviewed
  "sources": [{"title": "Python Tutorial", "url": "https://docs.python.org/3/tutorial/"}],
  "subskills": [
    {
      "id": "python.functions",           // <topic>.<slug>, slug = [a-z0-9-]+
      "name": "Functions",
      "description": "Define, call and compose functions; scope and arguments.",
      "levels": [1, 4],                   // authored difficulty band this subskill spans
      "prerequisites": ["python.fundamentals"],  // subskill ids, same or other topic
      "objectives": [
        {
          "id": "python.functions.arguments",    // <subskill id>.<slug>
          "statement": "Predict how positional, keyword and default arguments bind to parameters.",
          "cognitive": "apply",            // remember|understand|apply|analyze|evaluate|create
          "levels": [1, 3],
          "assessable_by": ["mcq", "code_output"]  // mcq|code_output|debugging|numerical|scenario|practical
        }
      ]
    }
  ]
}
```
Rules (enforced by `python -m ml.taxonomy validate`): ids unique globally;
prefixes match parent; prerequisites reference existing subskills; prerequisite
graph acyclic; 4–12 subskills per topic; 2–5 objectives per subskill; levels
within 1–5 and min ≤ max; objective levels inside subskill levels; https
source URLs; statements are measurable (start with a verb, ≤ 200 chars).

## 2. Question → taxonomy map: `ml/data/taxonomy/question-map.json`
```json
{"version": "...", "method": "embedding-nearest-objective", "model": "<retriever id>",
 "rows": {"<question id>": {"subskill_id": "...", "objective_id": "...", "margin": 0.07, "review": false}}}
```
`review: true` when margin < 0.03 or similarity < 0.35. Existing question IDs and
answer keys never change.

## 3. Generated question item (offline pipeline)
`ml/content_pipeline/schema.py` is authoritative. Fields:
`id` (`gen-<topic>-<sha1[:16]>`), `version` (int), `topic`, `subskill_id`,
`objective_id`, `family_id`, `type` (mcq|code_output|debugging|numerical|scenario),
`difficulty` (1–5), `cognitive`, `prompt`, `code` (optional, language-tagged),
`options` (2–5, unique), `correct_index`, `explanation`, `option_feedback`
(one per option), `estimated_seconds`, `sources` ([{title,url}]),
`tech_versions` (e.g. {"python": "3.12"}), `generation` ({batch_id, agent,
model_tier, created_at}), `verification` ({blind_solve: {agent, answer_index,
agrees}, deterministic: {kind, passed, output}|null, review: {agent, verdict,
flags[]}}), `status`, `provenance` (human_reviewed | machine_verified |
machine_reviewed_provisional), `eligible` (bool), `quality_flags` ([]).

Serving shape is the existing bank row plus `subskill_id`, `objective_id`,
`family_id`, `version`, `generation_status`.

## 4. ML service `/assessment` additions (all optional, backward compatible)
Request: `recent_question_ids: string[] (≤ 2000)`, `seen_question_ids: string[] (≤ 5000)`,
`seen_family_ids: string[] (≤ 5000)`, `per_skill_difficulty: {skill_id: 1..5}`,
`allow_revision: bool` (lets recent items back in only when nothing else exists).
Response additions: `coverage: "full" | "limited"`,
`difficulty_fallbacks: [{skill_id, requested, served}]`, and per question
`subskill_id`, `objective_id`, `family_id`, `version`, `option_count`.

## 5. Database (migration `20261210120000_learning_engine_v2.sql`, additive)
- `question_exposures` — one row per served question: `user_id, session_id,
  question_id, question_version, family_id, skill_id, subskill_id, objective_id,
  difficulty, purpose, served_at, answered_at, selected_index, is_correct`.
  Unique `(user_id, session_id, question_id)`. Owner SELECT; writes service_role only.
- `user_review_schedule` — `(user_id, review_key)` PK, `skill_id, step, due_at,
  last_correct, updated_at`. Owner SELECT; service_role writes.
- `question_reports` — learner reports: `reason` ∈ incorrect_answer |
  multiple_valid | unclear | outdated | irrelevant | wrong_difficulty |
  repetitive; `details ≤ 1000`; `status` open|triaged|resolved|rejected.
  Owner INSERT/SELECT own; staff SELECT/UPDATE status. One open report per
  (user, question, reason).
- `assessment_sessions` — adaptive state (contains keys): service_role only,
  no grants to anon/authenticated.
- `vf_commit_assessment_v2(p_id, p_user_id, p_grade, p_answers, p_evidence)` —
  service_role only; see D8.

`p_evidence` = `[{question_id, question_version, family_id, skill_id,
subskill_id, objective_id, difficulty, selected_index, is_correct, review_key}]`,
length = number of graded questions; ids must equal `p_grade.review[*].id`.
