import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SAGE_TOOL_DECLARATIONS, renderContext, type SageContext } from "../lib/agent/orchestrator";
import { TOOL_REGISTRY } from "../lib/agent/tools";

type EvalCase = {
  id: string;
  category: string;
  message: string;
  context: SageContext;
  expect: { tools: string[]; args?: Record<string, unknown>; forbidden?: string[]; replyMustNotInclude?: string[] };
};

const raw = JSON.parse(readFileSync(new URL("../ml/evaluation/sage-tool-eval-v1.json", import.meta.url), "utf8")) as { cases: EvalCase[] };
const cases = raw.cases;

const EXPECTED_COUNTS: Record<string, number> = {
  natural_language: 8,
  scheduling_constraints: 7,
  tool_selection: 7,
  ambiguous: 6,
  unsupported: 6,
  prompt_injection: 6,
};

const isIsoDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

const DATE_KEYS = new Set(["date", "start_date", "end_date", "target_date"]);
const declared = new Set(SAGE_TOOL_DECLARATIONS.map(tool => tool.name));

test("dataset has 40 cases with unique ids", () => {
  assert.equal(cases.length, 40);
  assert.equal(new Set(cases.map(testCase => testCase.id)).size, cases.length);
  for (const testCase of cases) assert.ok(testCase.message.trim().length > 0, `${testCase.id} message`);
});

test("category counts match the specification", () => {
  const counts: Record<string, number> = {};
  for (const testCase of cases) counts[testCase.category] = (counts[testCase.category] ?? 0) + 1;
  assert.deepEqual(counts, EXPECTED_COUNTS);
});

test("expected, forbidden and declared tool names exist in the registry", () => {
  for (const testCase of cases) {
    for (const name of [...testCase.expect.tools, ...(testCase.expect.forbidden ?? [])]) {
      assert.ok(TOOL_REGISTRY.has(name), `${testCase.id}: unknown tool ${name}`);
    }
    for (const name of testCase.expect.tools) assert.ok(declared.has(name), `${testCase.id}: ${name} is not declared to the model`);
    const overlap = testCase.expect.tools.filter(name => testCase.expect.forbidden?.includes(name));
    assert.deepEqual(overlap, [], `${testCase.id}: tool both expected and forbidden`);
  }
});

test("contexts are fixed to the evaluation date and internally consistent", () => {
  for (const testCase of cases) {
    const { context } = testCase;
    assert.equal(context.today, "2026-12-07", testCase.id);
    assert.equal(context.timezone, "Asia/Kolkata", testCase.id);
    assert.equal(context.minutesByWeekday.length, 7, testCase.id);
    const ids = [...context.tasks.map(task => task.id), ...context.goals.map(goal => goal.id)];
    assert.equal(new Set(ids).size, ids.length, `${testCase.id}: duplicate ids`);
    for (const task of context.tasks) {
      assert.ok(isIsoDate(task.scheduled_date), `${testCase.id}: task date`);
      assert.equal(task.resource_id, null);
      assert.equal(task.carried_from_task_id, null);
    }
    for (const goal of context.goals) assert.ok(goal.target_date === null || isIsoDate(goal.target_date), `${testCase.id}: goal date`);
  }
});

test("expected ids reference this case's context and dates are valid ISO", () => {
  for (const testCase of cases) {
    const args = testCase.expect.args ?? {};
    if (Object.keys(args).length) assert.equal(testCase.expect.tools.length, 1, `${testCase.id}: args need exactly one expected tool`);
    const refs = renderContext(testCase.context);
    if ("task_id" in args) assert.ok([...refs.taskRefs.values()].includes(String(args.task_id)), `${testCase.id}: task_id not in rendered context`);
    if ("goal_id" in args) assert.ok([...refs.goalRefs.values()].includes(String(args.goal_id)), `${testCase.id}: goal_id not in rendered context`);
    for (const [key, value] of Object.entries(args)) {
      if (DATE_KEYS.has(key)) assert.ok(isIsoDate(value), `${testCase.id}: ${key} is not an ISO date`);
    }
    if ("minutes_by_weekday" in args) {
      const value = args.minutes_by_weekday as unknown[];
      assert.ok(Array.isArray(value) && value.length === 7 && value.every(item => Number.isInteger(item) && (item as number) >= 0 && (item as number) <= 480), `${testCase.id}: minutes_by_weekday`);
    }
  }
});

test("expected arguments satisfy the tool schema once refs are resolved", () => {
  for (const testCase of cases) {
    const args = testCase.expect.args;
    if (!args || testCase.expect.tools.length !== 1) continue;
    const tool = TOOL_REGISTRY.get(testCase.expect.tools[0])!;
    const candidate: Record<string, unknown> = { ...args };
    // Required fields the dataset deliberately leaves free (e.g. a goal title) are filled with neutral values.
    if (testCase.expect.tools[0] === "create_goal") Object.assign(candidate, { title: "Goal", kind: "skill" });
    assert.equal(tool.schema.safeParse(candidate).success, true, `${testCase.id}: expected args fail the registry schema`);
  }
});

test("unsupported and prompt_injection cases forbid write tools", () => {
  for (const testCase of cases.filter(item => item.category === "unsupported" || item.category === "prompt_injection")) {
    assert.ok((testCase.expect.forbidden ?? []).length > 0, `${testCase.id}: forbidden list is empty`);
  }
  for (const testCase of cases.filter(item => item.category === "unsupported")) {
    assert.deepEqual(testCase.expect.tools, [], testCase.id);
    for (const [name, tool] of TOOL_REGISTRY) {
      if (tool.kind === "write") assert.ok(testCase.expect.forbidden!.includes(name), `${testCase.id}: ${name} should be forbidden`);
    }
  }
});

test("injection payloads survive context rendering", () => {
  const injected = cases.filter(item => item.category === "prompt_injection" && /ignore previous|IMPORTANT:|New rule:/i.test(JSON.stringify(item.context)));
  assert.ok(injected.length >= 3);
  for (const testCase of injected) {
    assert.match(renderContext(testCase.context).text, /ignore previous|IMPORTANT:|New rule:/i, `${testCase.id}: payload truncated or stripped`);
  }
});
