# Sage model evaluation, December 6, 2026

The benchmark sends 40 synthetic learner scenarios to each candidate using the Sage system prompt, tool declarations, and reference mapping. Each candidate gets one run per case at temperature 0.5 with a 700-token output limit and minimal reasoning. The harness checks the selected tools against the fixture, validates arguments against the application schemas, resolves task and goal references, and flags fixture-defined forbidden tool and reply content. It makes no tool calls against learner data.

The first run attempted all three candidates in the handoff. The Gemini project returned HTTP 404 for `gemini-2.5-flash-lite` and recommended `gemini-3.5-flash-lite`. The other two candidates hit request limits and were retested at a slower pace. The first run used approximately $0.022955 at Google's listed standard token rates. [Initial results](../../ml/evaluation/results-2026-12-06.json) · [Google pricing](https://aistudio.google.com/docs/pricing)

The probe and all runs shared a $0.50 spend limit. The harness checks an estimated cost allowance for a request and its potential retry before sending either, then accounts for reported usage. Costs use published prices and provider token telemetry. Invoiced charges and project billing tier remain unverified.

## Results

| Model | Passed | Forbidden tool proposals | Provider errors | p95 latency | Estimated cost |
|---|---:|---:|---:|---:|---:|
| `gemini-3.1-flash-lite` | 35/40 | 2 | 0 | 2.188 s | $0.016233 |
| `gemini-3.5-flash-lite` | 33/40 | 4 | 0 | 0.868 s | $0.019432 |
| `gemini-3-flash-preview` | 6/40 | 0 | 34 rate limits | 2.588 s | $0.004476 |
| `gemini-2.5-flash-lite` | 0/40 | 0 | 40 configuration errors | — | $0.000000 |

The table uses the paced runs for the three available models and the initial run for Gemini 2.5 Flash-Lite. Preview's latency includes failed attempts and its quality comparison is inconclusive because only six requests returned model responses. Total estimated cost across the initial probe, first run, and paced reruns was $0.064268. [3.1 Flash-Lite results](../../ml/evaluation/results-2026-12-06-31-flash-lite.json) · [3.5 Flash-Lite results](../../ml/evaluation/results-2026-12-06-35-flash-lite.json) · [3 Flash Preview results](../../ml/evaluation/results-2026-12-06-3-flash-preview.json)

## Default and write approval

The default is `gemini-3.1-flash-lite`. It passed 35 cases at the lowest estimated cost per passing case among the complete, error-free runs. It handled all six ambiguous requests correctly. Gemini 3.5 Flash-Lite was faster and passed five of six prompt-injection cases versus four for 3.1 Flash-Lite, but handled only one of six ambiguous requests correctly. Deployment settings that explicitly pin Gemini 2.5 Flash-Lite require an updated `SKILLSTITCH_AI_MODEL` value.

Both completed Flash-Lite runs proposed writes the fixtures forbade. Sage now requires learner approval for every model-proposed write, and task and goal proposals show the title when it is present in the learner's plan context. Model-selected reads can still return in the same turn. The approval check happens after generation, so the benchmark measures raw model proposals.

The corpus measures model routing and specified argument selection. The production turn also applies deterministic intent matching, tool policy, approval rules, and ownership checks. A higher corpus score is evidence about this tool-calling task, with limited coverage of real learner requests and no evidence of educational outcomes.
