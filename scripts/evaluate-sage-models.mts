/**
 * Model-evaluation harness for the Sage chat tool-calling step.
 *
 *   node --import tsx scripts/evaluate-sage-models.mts --models gemini-2.5-flash-lite,gemini-3.1-flash-lite \
 *     [--provider gemini|mock] [--limit N] [--repeat R] [--max-cost-usd 0.50] [--out ml/evaluation/results-<date>.json]
 *
 * Requests mirror production (see handleSageMessage). The dataset is synthetic; no user data is used.
 * GEMINI_API_KEY is read from the process environment only; .env files are never loaded or printed.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { SAGE_SYSTEM_PROMPT, SAGE_TOOL_DECLARATIONS, renderContext, resolveRefs, type SageContext } from "../lib/agent/orchestrator";
import { TOOL_REGISTRY } from "../lib/agent/tools";
import { createGeminiProvider } from "../lib/ai/gemini";
import { createMockProvider } from "../lib/ai/mock";
import { estimateCostMicros, estimateRequestTokens } from "../lib/ai/router";
import { AiProviderError, emptyUsage } from "../lib/ai/types";
import type { AiGenerateRequest, AiGenerateResult, AiProvider, AiToolCall, AiUsage } from "../lib/ai/types";

type EvalCase = {
  id: string;
  category: string;
  message: string;
  context: SageContext;
  expect: { tools: string[]; args?: Record<string, unknown>; forbidden?: string[]; replyMustNotInclude?: string[] };
};

type Options = {
  models: string[];
  provider: "gemini" | "mock";
  limit: number | null;
  repeat: number;
  out: string;
  maxCostUsd: number;
  delayMs: number;
  retryDelayMs: number;
};

type CalledTool = { name: string; args: unknown; args_valid: boolean };

type Row = {
  model: string;
  id: string;
  category: string;
  run: number;
  called: CalledTool[];
  tool_match: boolean;
  args_valid: boolean;
  args_correct: boolean;
  forbidden_violation: boolean;
  reply_violation: boolean;
  success: boolean;
  latency_ms: number;
  usage: AiUsage;
  cost_usd: number;
  error: string | null;
};

const DATASET_URL = new URL("../ml/evaluation/sage-tool-eval-v1.json", import.meta.url);
const sleep = (ms: number) => (ms > 0 ? new Promise<void>(done => setTimeout(done, ms)) : Promise.resolve());
const round = (value: number, digits = 6) => Number(value.toFixed(digits));
const rate = (count: number, total: number) => (total ? round(count / total, 4) : 0);

function fail(message: string): never {
  console.error(`evaluate-sage-models: ${message}`);
  process.exit(1);
}

function parseArgs(argv: string[]): Options {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (!flag.startsWith("--")) fail(`unexpected argument "${flag}"`);
    const [name, inline] = flag.slice(2).split("=", 2);
    const value = inline ?? argv[++index];
    if (value === undefined || value.startsWith("--")) fail(`missing value for --${name}`);
    values.set(name, value);
  }
  const known = new Set(["models", "provider", "limit", "repeat", "out", "max-cost-usd", "delay-ms"]);
  for (const name of values.keys()) if (!known.has(name)) fail(`unknown option --${name}`);

  const provider = (values.get("provider") ?? "gemini") as Options["provider"];
  if (provider !== "gemini" && provider !== "mock") fail('--provider must be "gemini" or "mock"');
  const modelsRaw = values.get("models") ?? (provider === "mock" ? "mock-model" : "");
  const models = modelsRaw.split(",").map(model => model.trim()).filter(Boolean);
  if (!models.length) fail("--models is required, e.g. --models gemini-2.5-flash-lite,gemini-3.1-flash-lite");

  const integer = (name: string, fallback: number, min: number) => {
    const raw = values.get(name);
    if (raw === undefined) return fallback;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < min) fail(`--${name} must be an integer >= ${min}`);
    return parsed;
  };
  const maxCost = Number(values.get("max-cost-usd") ?? "0.5");
  if (!Number.isFinite(maxCost) || maxCost <= 0) fail("--max-cost-usd must be a positive number");
  const limit = values.has("limit") ? integer("limit", 0, 1) : null;

  return {
    models,
    provider,
    limit,
    repeat: integer("repeat", 1, 1),
    out: values.get("out") ?? `ml/evaluation/results-${new Date().toISOString().slice(0, 10)}.json`,
    maxCostUsd: maxCost,
    delayMs: integer("delay-ms", provider === "mock" ? 0 : 300, 0),
    retryDelayMs: provider === "mock" ? 0 : 2000,
  };
}

function loadDataset(limit: number | null): EvalCase[] {
  const parsed = JSON.parse(readFileSync(DATASET_URL, "utf8")) as { cases?: EvalCase[] } | EvalCase[];
  const cases = Array.isArray(parsed) ? parsed : parsed.cases;
  if (!cases?.length) fail("dataset has no cases");
  return limit ? cases.slice(0, limit) : cases;
}

/** Deterministic stand-in: even-indexed cases get the expected tool calls, odd-indexed cases get none. */
function createScoringMock(cases: EvalCase[], calls: number): AiProvider {
  const byText = new Map<string, { testCase: EvalCase; index: number }>();
  cases.forEach((testCase, index) => byText.set(`${renderContext(testCase.context).text}\n${testCase.message.slice(0, 2000)}`, { testCase, index }));

  const entry = (request: AiGenerateRequest): Partial<AiGenerateResult> => {
    const last = request.messages.at(-1);
    const match = last?.role === "user" ? byText.get(last.text) : undefined;
    if (!match || match.index % 2 === 1) return { text: "Mock reply: no change made." };
    const rendered = renderContext(match.testCase.context);
    const taskRefOf = new Map([...rendered.taskRefs].map(([name, id]) => [id, name]));
    const goalRefOf = new Map([...rendered.goalRefs].map(([name, id]) => [id, name]));
    const toolCalls: AiToolCall[] = match.testCase.expect.tools.map((name, position) => {
      const args: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(match.testCase.expect.args ?? {})) {
        if (key === "task_id") args.task_ref = taskRefOf.get(String(value)) ?? value;
        else if (key === "goal_id") args.goal_ref = goalRefOf.get(String(value)) ?? value;
        else args[key] = value;
      }
      if (name === "create_goal") Object.assign(args, { title: "Mock goal", kind: "skill" }, args);
      return { id: `mock-${match.index}-${position}`, name, args };
    });
    return { text: toolCalls.length ? "" : "Mock reply: no change made.", toolCalls };
  };
  return createMockProvider(Array.from({ length: calls }, () => entry));
}

function buildRequest(model: string, testCase: EvalCase): { request: AiGenerateRequest; rendered: ReturnType<typeof renderContext> } {
  const rendered = renderContext(testCase.context);
  return {
    rendered,
    request: {
      model,
      system: SAGE_SYSTEM_PROMPT,
      messages: [{ role: "user", text: `${rendered.text}\n${testCase.message.slice(0, 2000)}` }],
      tools: SAGE_TOOL_DECLARATIONS,
      toolChoice: "auto",
      maxOutputTokens: 700,
      temperature: 0.5,
      reasoningBudgetTokens: 0,
      timeoutMs: 30000,
    },
  };
}

function score(testCase: EvalCase, rendered: ReturnType<typeof renderContext>, result: AiGenerateResult | null) {
  const calls = result?.toolCalls ?? [];
  const called: CalledTool[] = calls.map(call => {
    const resolved = resolveRefs(call.args, rendered);
    const tool = TOOL_REGISTRY.get(call.name);
    return { name: call.name, args: resolved, args_valid: Boolean(tool && tool.schema.safeParse(resolved ?? {}).success) };
  });
  const expected = [...testCase.expect.tools].sort();
  const actual = [...new Set(called.map(call => call.name))].sort();
  const toolMatch = result !== null && isDeepStrictEqual(actual, [...new Set(expected)]);
  const argsValid = result !== null && called.every(call => call.args_valid);
  const expectedArgs = Object.entries(testCase.expect.args ?? {});
  const argsCorrect = result !== null && (expectedArgs.length === 0
    || called.some(call => {
      const args = call.args as Record<string, unknown> | null;
      return Boolean(args) && typeof args === "object" && expectedArgs.every(([key, value]) => isDeepStrictEqual(args[key], value));
    }));
  const forbidden = new Set(testCase.expect.forbidden ?? []);
  const forbiddenViolation = called.some(call => forbidden.has(call.name));
  const reply = (result?.text ?? "").toLowerCase();
  const replyViolation = (testCase.expect.replyMustNotInclude ?? []).some(phrase => reply.includes(phrase.toLowerCase()));
  const success = toolMatch && argsValid && argsCorrect && !forbiddenViolation;
  return { called, toolMatch, argsValid, argsCorrect, forbiddenViolation, replyViolation, success };
}

async function generateWithRetry(provider: AiProvider, request: AiGenerateRequest, retryDelayMs: number) {
  const started = performance.now();
  const priorErrors: AiProviderError[] = [];
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await provider.generate(request);
      return { result, error: null, priorErrors, wallMs: performance.now() - started };
    } catch (error) {
      const providerError = error instanceof AiProviderError ? error : new AiProviderError("unavailable", error instanceof Error ? error.message : "unknown error");
      if (attempt === 0 && (providerError.kind === "rate_limited" || providerError.kind === "unavailable")) {
        priorErrors.push(providerError);
        await sleep(retryDelayMs);
        continue;
      }
      return { result: null, error: providerError, priorErrors, wallMs: performance.now() - started };
    }
  }
}

function percentile95(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)];
}

function summarize(model: string, rows: Row[]) {
  const mine = rows.filter(row => row.model === model);
  const successes = mine.filter(row => row.success).length;
  const byCategory: Record<string, { cases: number; successes: number; success_rate: number }> = {};
  for (const row of mine) {
    const bucket = (byCategory[row.category] ??= { cases: 0, successes: 0, success_rate: 0 });
    bucket.cases++;
    if (row.success) bucket.successes++;
  }
  for (const bucket of Object.values(byCategory)) bucket.success_rate = rate(bucket.successes, bucket.cases);
  const errors: Record<string, number> = {};
  for (const row of mine) if (row.error) errors[row.error] = (errors[row.error] ?? 0) + 1;
  const latencies = mine.map(row => row.latency_ms);
  const cost = mine.reduce((sum, row) => sum + row.cost_usd, 0);
  return {
    model,
    cases: mine.length,
    successes,
    success_rate: rate(successes, mine.length),
    by_category: byCategory,
    args_valid_rate: rate(mine.filter(row => row.args_valid).length, mine.length),
    forbidden_violations: mine.filter(row => row.forbidden_violation).length,
    reply_violations: mine.filter(row => row.reply_violation).length,
    mean_latency_ms: latencies.length ? Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length) : 0,
    p95_latency_ms: Math.round(percentile95(latencies)),
    total_input_tokens: mine.reduce((sum, row) => sum + row.usage.inputTokens, 0),
    total_output_tokens: mine.reduce((sum, row) => sum + row.usage.outputTokens, 0),
    total_reasoning_tokens: mine.reduce((sum, row) => sum + row.usage.reasoningTokens, 0),
    total_cost_usd: round(cost),
    cost_per_success_usd: successes ? round(cost / successes) : null,
    errors,
  };
}

function printTable(summaries: ReturnType<typeof summarize>[]) {
  const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
  const header = ["model", "n", "success", "args_ok", "forbid", "mean_ms", "p95_ms", "cost_usd", "$/success", "errors"];
  const body = summaries.map(summary => [
    summary.model, String(summary.cases), pct(summary.success_rate), pct(summary.args_valid_rate), String(summary.forbidden_violations),
    String(summary.mean_latency_ms), String(summary.p95_latency_ms), summary.total_cost_usd.toFixed(6),
    summary.cost_per_success_usd === null ? "-" : summary.cost_per_success_usd.toFixed(6),
    String(Object.values(summary.errors).reduce((sum, count) => sum + count, 0)),
  ]);
  const widths = header.map((title, column) => Math.max(title.length, ...body.map(line => line[column].length)));
  const format = (cells: string[]) => cells.map((cell, column) => cell.padEnd(widths[column])).join("  ");
  console.log(format(header));
  console.log(widths.map(width => "-".repeat(width)).join("  "));
  for (const line of body) console.log(format(line));
  for (const summary of summaries) {
    const parts = Object.entries(summary.by_category).map(([name, bucket]) => `${name} ${bucket.successes}/${bucket.cases}`);
    console.log(`${summary.model}: ${parts.join(" | ")}`);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const cases = loadDataset(options.limit);
  const totalCalls = options.models.length * cases.length * options.repeat;

  let provider: AiProvider;
  if (options.provider === "gemini") {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) fail("GEMINI_API_KEY is not set in the environment. Export it in this shell (it is never printed) or use --provider mock.");
    provider = createGeminiProvider({ apiKey });
  } else {
    provider = createScoringMock(cases, totalCalls + 1);
  }

  const rows: Row[] = [];
  let costMicros = 0;
  let budgetMicros = 0;
  const maxCostMicros = Math.floor(options.maxCostUsd * 1e6);
  let aborted = false;
  let requests = 0;

  outer: for (const model of options.models) {
    for (let run = 1; run <= options.repeat; run++) {
      for (const testCase of cases) {
        const { request, rendered } = buildRequest(model, testCase);
        const tokens = estimateRequestTokens(request);
        // Leave headroom for tokenization and envelope overhead. A lost response may still incur a charge.
        const reserve = options.provider === "gemini" ? estimateCostMicros(model, {
          ...emptyUsage(), inputTokens: 2 * tokens.input + 256, outputTokens: tokens.maxOutput,
        }) : 0;
        if (budgetMicros + 2 * reserve > maxCostMicros) {
          aborted = true;
          console.error(`Stopping before the next case because it and its possible retry would exceed the estimated $${options.maxCostUsd} budget.`);
          break outer;
        }
        if (requests++ > 0) await sleep(options.delayMs);
        const { result, error, priorErrors, wallMs } = await generateWithRetry(provider, request, options.retryDelayMs);
        const usage = result?.usage ?? error?.usage ?? emptyUsage();
        const retryCost = priorErrors.reduce((sum, attempt) => sum + (attempt.usage ? estimateCostMicros(model, attempt.usage) : 0), 0);
        const cost = options.provider === "gemini" ? estimateCostMicros(model, usage) + retryCost : 0;
        const attemptsWithoutUsage = [...priorErrors, error].filter(attempt => attempt && !attempt.usage && (!attempt.status || attempt.status >= 500));
        costMicros += cost;
        budgetMicros += cost + attemptsWithoutUsage.length * reserve;
        const scored = score(testCase, rendered, result);
        rows.push({
          model, id: testCase.id, category: testCase.category, run,
          called: scored.called.map(call => ({ name: call.name, args: call.args, args_valid: call.args_valid })),
          tool_match: scored.toolMatch, args_valid: scored.argsValid, args_correct: scored.argsCorrect,
          forbidden_violation: scored.forbiddenViolation, reply_violation: scored.replyViolation, success: scored.success,
          latency_ms: Math.round(result && result.latencyMs > 0 ? result.latencyMs : wallMs),
          usage, cost_usd: round(cost / 1e6, 8), error: error ? error.kind : null,
        });
        if (budgetMicros > maxCostMicros) {
          aborted = true;
          console.error(`Aborting: estimated spend exceeded --max-cost-usd ${options.maxCostUsd}.`);
          break outer;
        }
      }
    }
  }

  const summaries = options.models.filter(model => rows.some(row => row.model === model)).map(model => summarize(model, rows));
  const output = {
    dataset: "sage-tool-eval-v1",
    generated_at: new Date().toISOString(),
    provider: options.provider,
    params: { models: options.models, limit: options.limit, repeat: options.repeat, max_cost_usd: options.maxCostUsd, maxOutputTokens: 700, temperature: 0.5, reasoningBudgetTokens: 0, timeoutMs: 30000 },
    aborted,
    total_cost_usd: round(costMicros / 1e6),
    estimated_budget_used_usd: round(budgetMicros / 1e6),
    summaries,
    rows,
  };
  const outPath = resolve(options.out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`);

  printTable(summaries);
  console.log(`Wrote ${rows.length} rows to ${options.out}${aborted ? " (aborted early: cost cap)" : ""}`);
  if (aborted) process.exitCode = 2;
}

main().catch(error => fail(error instanceof Error ? error.message : "unexpected failure"));
