# Learning Intelligence Engine V2

Entry point for the V2 upgrade (branch `learning-engine-v2`). Read in this order:

1. **This file**: architecture summary and audit findings.
2. [DECISIONS.md](DECISIONS.md): binding design decisions D1–D13.
3. [DATA_CONTRACTS.md](DATA_CONTRACTS.md): file, API and database shapes.
4. [TASK_REGISTRY.md](TASK_REGISTRY.md): what is done, in progress, blocked, next.
5. [CONTENT_GENERATION.md](CONTENT_GENERATION.md), [QUALITY_REPORT.md](QUALITY_REPORT.md),
   [TEST_RESULTS.md](TEST_RESULTS.md), [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md).

## Audit findings (verified 2026-12-10 against commit 5316552)

| Area | Finding | Evidence |
|---|---|---|
| Bank size | 3,711 rows, 38 excluded by the quality registry, 344 resources, 55 topics, 60 careers | `load_learning_content()` |
| Coverage | 48 of 55 topics hold exactly 48 questions; `python` holds 47 | per-topic count |
| Difficulty | L1 1,454 · L2 856 · L3 1,351 · **L4 6 · L5 6**. Levels 4–5 are effectively absent | per-level count |
| Objectives | `objective_id` on 3,100 rows, but they number questions one-to-one (`git-01`, `git-02`), so they are not reusable learning objectives | 2,711 distinct ids |
| Score blend | Fixed `old×0.7 + new×0.3` in `vf_commit_assessment` and in the demo path, whatever the evidence size or difficulty | `20261110130000_resource_progress_scope.sql` |
| Difficulty adaptation | Session-level ±1 from the last 5 attempts; foundation learners are capped at level 2 and intermediate learners are pinned at 3 (`careerAssessmentDifficulty`); the ML service caps all skills to the weakest bank (`min(available)`) | `lib/learningContext.ts`, `lib/careerCatalog.ts`, `ml/service.py` |
| Repetition | No exposure tracking. Selection is similarity + Gumbel noise, so repeats across sessions are common | `ml/service.py` |
| Prioritisation | Two algorithms: `gapLogic.priorityScore` (category rank; used by roadmap generate and the roadmap UI) and `learningPlan.rankLearningSkills` (gap × importance; used by the dashboard and Sage planner) | grep |
| Unassessed and weak | `rankLearningSkills` separates them, but `roadmap/generate` stores `score ?? 0`, so unassessed skills become "Missing" | route source |
| Sessions | AES-GCM sealed stateless tokens, up to 20 questions, 2-hour expiry, ledger-based idempotent commit (sound; kept) | `lib/assessments.ts` |
| Security baseline | Grading is server-side; progress tables accept service-role writes only; the RPC is service-only (sound; kept) | `20261106120000_atomic_grading.sql` |

## Target architecture

```
           offline (no live LLM)                           runtime (deterministic)
 ┌───────────────────────────────┐        ┌───────────────────────────────────────────────┐
 │ taxonomy JSON  (ml/data/      │        │ Next.js route                                 │
 │   taxonomy/skills/*.json)     │──map──▶│  ├ load exposures/review schedule (Supabase)   │
 │ content_pipeline: generate →  │        │  ├ ML service /assessment (exclusions,        │
 │  validate → blind-solve →     │approved│  │   per-skill difficulty, metadata)          │
 │  deterministic verify →       │───────▶│  ├ seal token (fixed form) or                  │
 │  dedupe → review → approve    │        │  │   assessment_sessions (adaptive, CAS)       │
 └───────────────────────────────┘        │  ├ record exposures when served               │
                                          │  └ commit: vf_commit_assessment_v2            │
                                          │       (v1 ledger/XP + evidence + schedule)    │
                                          │ lib/learningEngine (pure):                     │
                                          │  mastery · adaptive · repetition · daily ·    │
                                          │  plan (canonical) · flags                     │
                                          └───────────────────────────────────────────────┘
```

Runtime cost: no LLM call in selection, grading, mastery, planning or review
scheduling. The existing ONNX retriever still ranks question relevance.
