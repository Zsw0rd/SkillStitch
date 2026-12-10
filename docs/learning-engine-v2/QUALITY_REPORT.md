# Quality report

| Metric | Value |
|---|---|
| Eligible bank (pre-V2) | 3,673 (L1 1,454 · L2 856 · L3 1,351 · L4 6 · L5 6) |
| Approved generated (V2 pilot) | 48 (L3 13 · L4 27 · L5 8); 46 machine_verified, 2 machine_reviewed_provisional, 0 human_reviewed |
| Needs revision / rejected | 29 / 0 (no wrong keys; main defect: difficulty inflated by about 1 level) |
| Total eligible if `ML_GENERATED_QUESTIONS=1` | 3,721, still far below the 8–10k beta target |
| Taxonomy | 401 subskills, 1,181 objectives, all machine_drafted |
| Question mapping | 3,711 mapped; 1,600 (43%) low-margin rows flagged for review; 8 subskills have no questions |

Live content analytics (p-correct, distractor rates, reports) appear in
`/admin/content-quality` once exposure tracking is enabled. Method and pilot
details: [CONTENT_GENERATION.md](CONTENT_GENERATION.md).
