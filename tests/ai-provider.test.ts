import assert from "node:assert/strict";
import test from "node:test";
import { createGeminiProvider, toGeminiSchema } from "../lib/ai/gemini";
import { getAiProvider } from "../lib/ai/index";
import { minimizeAiText } from "../lib/ai/privacy";
import { createMockProvider } from "../lib/ai/mock";
import {
  DEFAULT_PRICING,
  estimateCostMicros,
  estimateRequestTokens,
  pricingFor,
  resolveModel,
} from "../lib/ai/router";
import { AiProviderError } from "../lib/ai/types";
import type { AiGenerateRequest } from "../lib/ai/types";

const KEY = "AIzaSyTestKey0123456789abcdefghijk";

type Captured = { url: string; init: RequestInit; body: any };

function fakeFetch(respond: (call: Captured) => Response | Promise<Response>) {
  const calls: Captured[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Captured = { url: String(input), init: init ?? {}, body: JSON.parse(String(init?.body ?? "null")) };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const okBody = (parts: unknown[], extra: Record<string, unknown> = {}, finishReason = "STOP") => ({
  candidates: [{ content: { role: "model", parts }, finishReason }],
  usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
  ...extra,
});

const baseRequest = (overrides: Partial<AiGenerateRequest> = {}): AiGenerateRequest => ({
  model: "gemini-2.5-flash-lite",
  system: "Be brief.",
  messages: [{ role: "user", text: "hi" }],
  maxOutputTokens: 256,
  timeoutMs: 5000,
  ...overrides,
});

function providerWith(respond: (call: Captured) => Response | Promise<Response>) {
  const fake = fakeFetch(respond);
  return { ...fake, provider: createGeminiProvider({ apiKey: KEY, fetchImpl: fake.fetchImpl }) };
}

async function rejection(promise: Promise<unknown>): Promise<AiProviderError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof AiProviderError, `expected AiProviderError, got ${String(error)}`);
    return error;
  }
  assert.fail("expected rejection");
}

test("gemini sends the key only in the header and targets the model endpoint", async () => {
  const { provider, calls } = providerWith(() => jsonResponse(okBody([{ text: "hello" }])));
  const result = await provider.generate(baseRequest());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent");
  assert.equal(calls[0].init.method, "POST");
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers["x-goog-api-key"], KEY);
  assert.ok(!calls[0].url.includes(KEY));
  assert.ok(!calls[0].url.includes("key="));
  assert.equal(result.text, "hello");
  assert.equal(result.provider, "gemini");
  assert.equal(result.model, "gemini-2.5-flash-lite");
  assert.equal(provider.id, "gemini");
});

test("gemini honours a custom base URL", async () => {
  const fake = fakeFetch(() => jsonResponse(okBody([{ text: "x" }])));
  const provider = createGeminiProvider({ apiKey: KEY, baseUrl: "https://proxy.example.test/v1/", fetchImpl: fake.fetchImpl });
  await provider.generate(baseRequest());
  assert.equal(fake.calls[0].url, "https://proxy.example.test/v1/models/gemini-2.5-flash-lite:generateContent");
});

test("gemini rejects invalid model ids as config errors without calling the network", async () => {
  const { provider, calls } = providerWith(() => jsonResponse(okBody([])));
  for (const model of ["", "A", "Gemini-2.5", "gemini/../x", "gemini 2", "-gemini", "gemini?key=1", "g".repeat(70)]) {
    const error = await rejection(provider.generate(baseRequest({ model })));
    assert.equal(error.kind, "config", model);
    assert.equal(error.retryable, false);
  }
  assert.equal(calls.length, 0);
});

test("gemini reports a missing key as a config error", async () => {
  const provider = createGeminiProvider({ apiKey: "", fetchImpl: fakeFetch(() => jsonResponse({})).fetchImpl });
  assert.equal((await rejection(provider.generate(baseRequest()))).kind, "config");
});

test("gemini maps system, user, model and tool messages with merged tool responses", async () => {
  const { provider, calls } = providerWith(() => jsonResponse(okBody([{ text: "done" }])));
  await provider.generate(
    baseRequest({
      temperature: 0.3,
      messages: [
        { role: "user", text: "plan my week" },
        {
          role: "model",
          text: "",
          toolCalls: [
            { id: "call_0", name: "get_plan", args: { week: 1 }, signature: "sig-a" },
            { id: "abc123", name: "get_stats", args: {} },
          ],
        },
        { role: "tool", toolCallId: "call_0", name: "get_plan", result: { days: 5 } },
        { role: "tool", toolCallId: "abc123", name: "get_stats", result: [1, 2] },
        { role: "model", text: "Here you go", toolCalls: [] },
        { role: "user", text: "thanks" },
      ],
    }),
  );
  const body = calls[0].body;
  assert.deepEqual(body.systemInstruction, { parts: [{ text: "Be brief." }] });
  assert.deepEqual(body.generationConfig, { maxOutputTokens: 256, temperature: 0.3 });
  assert.deepEqual(body.contents, [
    { role: "user", parts: [{ text: "plan my week" }] },
    {
      role: "model",
      parts: [
        { functionCall: { name: "get_plan", args: { week: 1 } }, thoughtSignature: "sig-a" },
        { functionCall: { name: "get_stats", args: {}, id: "abc123" } },
      ],
    },
    {
      role: "user",
      parts: [
        { functionResponse: { name: "get_plan", response: { days: 5 } } },
        { functionResponse: { name: "get_stats", response: { result: [1, 2] } } },
      ],
    },
    { role: "model", parts: [{ text: "Here you go" }] },
    { role: "user", parts: [{ text: "thanks" }] },
  ]);
  assert.equal(body.tools, undefined);
  assert.equal(body.toolConfig, undefined);
});

test("gemini keeps model text before function calls", async () => {
  const { provider, calls } = providerWith(() => jsonResponse(okBody([{ text: "ok" }])));
  await provider.generate(
    baseRequest({
      messages: [{ role: "model", text: "checking", toolCalls: [{ id: "call_0", name: "t", args: { a: 1 } }] }],
    }),
  );
  assert.deepEqual(calls[0].body.contents[0].parts, [{ text: "checking" }, { functionCall: { name: "t", args: { a: 1 } } }]);
});

test("gemini maps tools and tool choice", async () => {
  const { provider, calls } = providerWith(() => jsonResponse(okBody([{ text: "ok" }])));
  const tools = [
    {
      name: "lookup",
      description: "Find a thing",
      parameters: { type: "object" as const, properties: { id: { type: "string" as const } }, required: ["id"] },
    },
  ];
  const expected: Array<["auto" | "none" | "required" | undefined, string | undefined]> = [
    ["auto", "AUTO"],
    ["none", "NONE"],
    ["required", "ANY"],
    [undefined, undefined],
  ];
  for (const [toolChoice, mode] of expected) {
    await provider.generate(baseRequest({ tools, toolChoice }));
    const body = calls[calls.length - 1].body;
    assert.deepEqual(body.tools, [
      {
        functionDeclarations: [
          {
            name: "lookup",
            description: "Find a thing",
            parameters: { type: "OBJECT", properties: { id: { type: "STRING" } }, required: ["id"] },
          },
        ],
      },
    ]);
    assert.deepEqual(body.toolConfig, mode ? { functionCallingConfig: { mode } } : undefined);
  }
});

test("toGeminiSchema uppercases types, keeps supported keys and drops the rest", () => {
  const schema = {
    type: "object",
    description: "root",
    properties: {
      name: { type: "string", maxLength: 40, enum: ["a", "b"], format: "date" },
      when: { type: "string", format: "date-time" },
      score: { type: "number", minimum: 0, maximum: 1 },
      count: { type: "integer" },
      ok: { type: "boolean" },
      tags: { type: "array", maxItems: 3, items: { type: "string" } },
    },
    required: ["name"],
    additionalProperties: false,
    $schema: "x",
    pattern: "^a",
  } as unknown as Parameters<typeof toGeminiSchema>[0];
  assert.deepEqual(toGeminiSchema(schema), {
    type: "OBJECT",
    description: "root",
    properties: {
      name: { type: "STRING", maxLength: 40, enum: ["a", "b"] },
      when: { type: "STRING", format: "date-time" },
      score: { type: "NUMBER", minimum: 0, maximum: 1 },
      count: { type: "INTEGER" },
      ok: { type: "BOOLEAN" },
      tags: { type: "ARRAY", maxItems: 3, items: { type: "STRING" } },
    },
    required: ["name"],
  });
});

test("gemini maps thinking config by model family", async () => {
  const { provider, calls } = providerWith(() => jsonResponse(okBody([{ text: "ok" }])));
  const cases: Array<[string, number | undefined, unknown]> = [
    ["gemini-2.5-flash-lite", 0, { thinkingBudget: 0 }],
    ["gemini-2.5-flash-lite", 1024, { thinkingBudget: 1024 }],
    ["gemini-3-flash-preview", 0, { thinkingLevel: "minimal" }],
    ["gemini-3-flash-preview", 2048, { thinkingLevel: "low" }],
    ["gemini-3.8-flash", 2049, { thinkingLevel: "high" }],
    ["gemini-3-flash-preview", undefined, undefined],
  ];
  for (const [model, budget, expected] of cases) {
    await provider.generate(baseRequest({ model, reasoningBudgetTokens: budget }));
    assert.deepEqual(calls[calls.length - 1].body.generationConfig.thinkingConfig, expected, `${model} ${budget}`);
  }
});

test("gemini sends the response schema and parses JSON output, stripping fences", async () => {
  const schema = { type: "object" as const, properties: { n: { type: "integer" as const } }, required: ["n"] };
  const texts = ['{"n":1}', '```json\n{"n":2}\n```', '```\n{"n":3}\n```'];
  let index = 0;
  const { provider, calls } = providerWith(() => jsonResponse(okBody([{ text: texts[index++] }])));
  const results = [];
  for (let i = 0; i < texts.length; i++) results.push(await provider.generate(baseRequest({ responseSchema: schema })));
  assert.deepEqual(results.map((r) => r.json), [{ n: 1 }, { n: 2 }, { n: 3 }]);
  const config = calls[0].body.generationConfig;
  assert.equal(config.responseMimeType, "application/json");
  assert.deepEqual(config.responseSchema, { type: "OBJECT", properties: { n: { type: "INTEGER" } }, required: ["n"] });
});

test("gemini fails with invalid_response and usage when structured output is not JSON", async () => {
  const { provider } = providerWith(() => jsonResponse(okBody([{ text: "not json" }])));
  const error = await rejection(provider.generate(baseRequest({ responseSchema: { type: "object" } })));
  assert.equal(error.kind, "invalid_response");
  assert.equal(error.retryable, false);
  assert.deepEqual(error.usage, { inputTokens: 10, outputTokens: 5, reasoningTokens: 0, cachedInputTokens: 0 });
});

test("gemini skips thought parts and concatenates text", async () => {
  const { provider } = providerWith(() =>
    jsonResponse(okBody([{ text: "internal", thought: true }, { text: "Hello, " }, { text: "world" }])),
  );
  const result = await provider.generate(baseRequest());
  assert.equal(result.text, "Hello, world");
  assert.deepEqual(result.toolCalls, []);
  assert.equal(result.finishReason, "stop");
});

test("gemini parses tool calls with ids, fallback ids and signatures", async () => {
  const { provider } = providerWith(() =>
    jsonResponse(
      okBody([
        { text: "let me check" },
        { functionCall: { name: "a", args: { x: 1 }, id: "given" }, thoughtSignature: "sig-1" },
        { functionCall: { name: "b" } },
      ]),
    ),
  );
  const result = await provider.generate(baseRequest());
  assert.deepEqual(result.toolCalls, [
    { id: "given", name: "a", args: { x: 1 }, signature: "sig-1" },
    { id: "call_1", name: "b", args: {}, signature: undefined },
  ]);
  assert.equal(result.text, "let me check");
  assert.equal(result.finishReason, "tool_calls");
});

test("gemini maps usage metadata with defaults", async () => {
  const full = providerWith(() =>
    jsonResponse(
      okBody([{ text: "x" }], {
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 7, cachedContentTokenCount: 40 },
      }),
    ),
  );
  assert.deepEqual((await full.provider.generate(baseRequest())).usage, {
    inputTokens: 100,
    outputTokens: 20,
    reasoningTokens: 7,
    cachedInputTokens: 40,
  });
  const empty = providerWith(() => jsonResponse({ candidates: [{ content: { parts: [{ text: "x" }] }, finishReason: "STOP" }] }));
  const result = await empty.provider.generate(baseRequest());
  assert.deepEqual(result.usage, { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedInputTokens: 0 });
  assert.ok(result.latencyMs >= 0);
});

test("gemini maps finish reasons", async () => {
  const cases: Array<[string, string]> = [
    ["STOP", "stop"],
    ["MAX_TOKENS", "max_tokens"],
    ["MALFORMED_FUNCTION_CALL", "other"],
    ["OTHER", "other"],
  ];
  for (const [finish, expected] of cases) {
    const { provider } = providerWith(() => jsonResponse(okBody([{ text: "x" }], {}, finish)));
    assert.equal((await provider.generate(baseRequest())).finishReason, expected, finish);
  }
});

test("gemini blocks safety finishes and prompt feedback with usage attached", async () => {
  for (const finish of ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"]) {
    const { provider } = providerWith(() => jsonResponse(okBody([], {}, finish)));
    const error = await rejection(provider.generate(baseRequest()));
    assert.equal(error.kind, "blocked", finish);
    assert.equal(error.retryable, false);
    assert.equal(error.usage?.inputTokens, 10);
  }
  const { provider } = providerWith(() =>
    jsonResponse({ promptFeedback: { blockReason: "SAFETY" }, usageMetadata: { promptTokenCount: 3 } }),
  );
  const error = await rejection(provider.generate(baseRequest()));
  assert.equal(error.kind, "blocked");
  assert.equal(error.usage?.inputTokens, 3);
});

test("gemini treats a response without candidates as invalid", async () => {
  const { provider } = providerWith(() => jsonResponse({ usageMetadata: { promptTokenCount: 4 } }));
  const error = await rejection(provider.generate(baseRequest()));
  assert.equal(error.kind, "invalid_response");
  assert.equal(error.usage?.inputTokens, 4);
});

test("gemini treats a non-JSON success body as invalid_response", async () => {
  const { provider } = providerWith(() => new Response("<html>", { status: 200 }));
  assert.equal((await rejection(provider.generate(baseRequest()))).kind, "invalid_response");
});

test("gemini maps HTTP statuses to error kinds and retryability", async () => {
  const cases: Array<[number, string, boolean]> = [
    [429, "rate_limited", true],
    [500, "unavailable", true],
    [503, "unavailable", true],
    [599, "unavailable", true],
    [400, "invalid_request", false],
    [401, "config", false],
    [403, "config", false],
    [404, "config", false],
  ];
  for (const [status, kind, retryable] of cases) {
    const { provider } = providerWith(() => jsonResponse({ error: { message: "nope" } }, status));
    const error = await rejection(provider.generate(baseRequest()));
    assert.equal(error.kind, kind, String(status));
    assert.equal(error.retryable, retryable, String(status));
    assert.equal(error.status, status);
    assert.match(error.message, /nope/);
  }
});

test("gemini error messages never contain the key or an unbounded provider body", async () => {
  const leaky = `bad key ${KEY} and AIzaSyAnotherKey0123456789abcdefg ${"x".repeat(1000)}`;
  const { provider } = providerWith(() => jsonResponse({ error: { message: leaky, details: ["secret-detail"] } }, 400));
  const error = await rejection(provider.generate(baseRequest()));
  assert.ok(!error.message.includes(KEY));
  assert.ok(!error.message.includes("AIzaSyAnother"));
  assert.ok(!error.message.includes("secret-detail"));
  assert.ok(error.message.length < 300);

  const raw = providerWith(() => new Response(`plain text with ${KEY}`, { status: 500 }));
  const rawError = await rejection(raw.provider.generate(baseRequest()));
  assert.ok(!rawError.message.includes(KEY));
  assert.ok(!rawError.message.includes("plain text"));
  assert.equal(rawError.kind, "unavailable");
});

test("gemini wraps network and unexpected failures in AiProviderError", async () => {
  const network = providerWith(() => {
    throw new TypeError(`fetch failed for ${KEY}`);
  });
  const networkError = await rejection(network.provider.generate(baseRequest()));
  assert.equal(networkError.kind, "unavailable");
  assert.equal(networkError.retryable, true);
  assert.ok(!networkError.message.includes(KEY));

  const weird = providerWith(() => {
    throw new RangeError(`boom ${KEY}`);
  });
  const weirdError = await rejection(weird.provider.generate(baseRequest()));
  assert.ok(weirdError instanceof AiProviderError);
  assert.ok(!weirdError.message.includes(KEY));
});

function waitForAbort(call: Captured): Promise<Response> {
  const signal = call.init.signal as AbortSignal;
  // AbortSignal.timeout timers are unref'd; a real fetch keeps the loop alive, so the fake must too.
  const keepAlive = setInterval(() => {}, 1000);
  return new Promise((_, reject) => {
    signal.addEventListener(
      "abort",
      () => {
        clearInterval(keepAlive);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

test("gemini times out with a retryable timeout error", async () => {
  const { provider } = providerWith(waitForAbort);
  const started = Date.now();
  const error = await rejection(provider.generate(baseRequest({ timeoutMs: 30 })));
  assert.equal(error.kind, "timeout");
  assert.equal(error.retryable, true);
  assert.ok(Date.now() - started < 2000);
});

test("gemini reports caller cancellation, including pre-aborted signals", async () => {
  const { provider, calls } = providerWith(waitForAbort);
  const controller = new AbortController();
  const pending = rejection(provider.generate(baseRequest({ signal: controller.signal, timeoutMs: 5000 })));
  setTimeout(() => controller.abort(), 10);
  const error = await pending;
  assert.equal(error.kind, "cancelled");
  assert.equal(error.retryable, false);

  const before = calls.length;
  const aborted = new AbortController();
  aborted.abort();
  assert.equal((await rejection(provider.generate(baseRequest({ signal: aborted.signal })))).kind, "cancelled");
  assert.equal(calls.length, before);
});

test("gemini declares its capabilities", () => {
  const provider = createGeminiProvider({ apiKey: KEY, fetchImpl: fakeFetch(() => jsonResponse({})).fetchImpl });
  assert.deepEqual(provider.capabilities("gemini-2.5-flash-lite"), {
    toolCalling: true,
    structuredOutput: true,
    reasoningControl: true,
    promptCaching: "implicit",
    maxInputTokens: 1048576,
    maxOutputTokens: 65536,
  });
});

test("mock provider returns scripted results with defaults and records calls", async () => {
  const mock = createMockProvider([
    { text: "abcdefgh" },
    { toolCalls: [{ id: "t1", name: "x", args: {} }] },
    { text: "custom", finishReason: "max_tokens", usage: { inputTokens: 1, outputTokens: 2, reasoningTokens: 3, cachedInputTokens: 4 } },
  ]);
  const request = baseRequest({ system: "12345678", messages: [{ role: "user", text: "1234" }] });
  const first = await mock.generate(request);
  assert.deepEqual(first, {
    provider: "mock",
    model: "gemini-2.5-flash-lite",
    text: "abcdefgh",
    toolCalls: [],
    finishReason: "stop",
    usage: { inputTokens: 3, outputTokens: 2, reasoningTokens: 0, cachedInputTokens: 0 },
    latencyMs: 0,
  });
  const second = await mock.generate(request);
  assert.equal(second.finishReason, "tool_calls");
  assert.equal(second.text, "");
  assert.equal(second.toolCalls[0].id, "t1");
  const third = await mock.generate(request);
  assert.equal(third.finishReason, "max_tokens");
  assert.deepEqual(third.usage, { inputTokens: 1, outputTokens: 2, reasoningTokens: 3, cachedInputTokens: 4 });
  assert.equal(mock.calls.length, 3);
  assert.equal(mock.calls[0], request);
  assert.equal(mock.id, "mock");
});

test("mock provider supports function entries, error entries and exhaustion", async () => {
  const mock = createMockProvider([
    (req) => ({ text: `echo:${req.messages.length}` }),
    new AiProviderError("rate_limited", "slow down", { status: 429 }),
    (req) => (req.model === "m" ? new AiProviderError("blocked", "no") : { text: "fine" }),
  ]);
  assert.equal((await mock.generate(baseRequest())).text, "echo:1");
  const limited = await rejection(mock.generate(baseRequest()));
  assert.equal(limited.kind, "rate_limited");
  assert.equal(limited.status, 429);
  assert.equal((await rejection(mock.generate(baseRequest({ model: "m" })))).kind, "blocked");
  const exhausted = await rejection(mock.generate(baseRequest()));
  assert.equal(exhausted.kind, "unavailable");
  assert.equal(exhausted.message, "mock script exhausted");
  assert.equal(mock.calls.length, 4);
});

test("mock provider honours an already aborted signal without consuming the script", async () => {
  const mock = createMockProvider([{ text: "kept" }]);
  const controller = new AbortController();
  controller.abort();
  assert.equal((await rejection(mock.generate(baseRequest({ signal: controller.signal })))).kind, "cancelled");
  assert.equal((await mock.generate(baseRequest())).text, "kept");
});

test("resolveModel reads env per purpose and falls back on invalid ids", () => {
  assert.equal(resolveModel("chat", {}), "gemini-3.1-flash-lite");
  for (const purpose of ["chat", "tool", "summary", "evaluation"] as const) {
    assert.equal(resolveModel(purpose, { SKILLSTITCH_AI_MODEL: "gemini-3.1-flash-lite" }), "gemini-3.1-flash-lite");
    assert.equal(resolveModel(purpose, { SKILLSTITCH_AI_ESCALATION_MODEL: "gemini-3.8-flash" }), "gemini-3.1-flash-lite");
  }
  assert.equal(resolveModel("escalation", {}), "gemini-3-flash-preview");
  assert.equal(
    resolveModel("escalation", { SKILLSTITCH_AI_MODEL: "gemini-3.1-flash-lite", SKILLSTITCH_AI_ESCALATION_MODEL: "gemini-3.8-flash" }),
    "gemini-3.8-flash",
  );
  assert.equal(resolveModel("chat", { SKILLSTITCH_AI_MODEL: "Bad Model/../x" }), "gemini-3.1-flash-lite");
  assert.equal(resolveModel("chat", { SKILLSTITCH_AI_MODEL: "" }), "gemini-3.1-flash-lite");
  assert.equal(resolveModel("escalation", { SKILLSTITCH_AI_ESCALATION_MODEL: "bad id" }), "gemini-3-flash-preview");
});

test("pricingFor uses defaults, valid overrides, ignores bad JSON and falls back conservatively", () => {
  assert.deepEqual(pricingFor("gemini-2.5-flash-lite", {}), DEFAULT_PRICING["gemini-2.5-flash-lite"]);
  assert.deepEqual(pricingFor("mock", {}), { inputPerMTok: 0, outputPerMTok: 0, cachedInputPerMTok: 0 });
  const unknown = { inputPerMTok: 2, outputPerMTok: 12, cachedInputPerMTok: 0.2 };
  assert.deepEqual(pricingFor("gemini-9-mystery", {}), unknown);
  assert.deepEqual(pricingFor("constructor", {}), unknown);

  const override = { inputPerMTok: 1, outputPerMTok: 2, cachedInputPerMTok: 0.5 };
  const env = { SKILLSTITCH_AI_PRICING: JSON.stringify({ "gemini-2.5-flash-lite": override, "gemini-9-mystery": override }) };
  assert.deepEqual(pricingFor("gemini-2.5-flash-lite", env), override);
  assert.deepEqual(pricingFor("gemini-9-mystery", env), override);
  assert.deepEqual(pricingFor("gemini-3.8-flash", env), DEFAULT_PRICING["gemini-3.8-flash"]);

  const defaults = DEFAULT_PRICING["gemini-2.5-flash-lite"];
  for (const bad of [
    "{not json",
    "[]",
    "null",
    JSON.stringify({ "gemini-2.5-flash-lite": { ...override, inputPerMTok: -1 } }),
    JSON.stringify({ "gemini-2.5-flash-lite": { ...override, outputPerMTok: 1001 } }),
    JSON.stringify({ "gemini-2.5-flash-lite": { ...override, cachedInputPerMTok: "1" } }),
    JSON.stringify({ "gemini-2.5-flash-lite": { inputPerMTok: 1 } }),
  ]) {
    assert.deepEqual(pricingFor("gemini-2.5-flash-lite", { SKILLSTITCH_AI_PRICING: bad }), defaults, bad);
  }
});

test("estimateCostMicros bills cached input separately and reasoning as output", () => {
  const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000, reasoningTokens: 0, cachedInputTokens: 0 };
  assert.equal(estimateCostMicros("gemini-2.5-flash-lite", usage, {}), 500_000);
  assert.equal(estimateCostMicros("gemini-2.5-flash-lite", { ...usage, cachedInputTokens: 1_000_000 }, {}), 410_000);
  assert.equal(estimateCostMicros("gemini-2.5-flash-lite", { ...usage, reasoningTokens: 1_000_000 }, {}), 900_000);
  assert.equal(estimateCostMicros("gemini-3-flash-preview", usage, {}), 3_500_000);
  assert.equal(estimateCostMicros("mock", usage, {}), 0);
  assert.equal(estimateCostMicros("unknown-model", usage, {}), 14_000_000);
  assert.equal(
    estimateCostMicros("gemini-2.5-flash-lite", { inputTokens: 1, outputTokens: 0, reasoningTokens: 0, cachedInputTokens: 0 }, {}),
    1,
  );
  assert.equal(
    estimateCostMicros("gemini-2.5-flash-lite", { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedInputTokens: 0 }, {}),
    0,
  );
  const result = estimateCostMicros("gemini-3.1-flash-lite", { inputTokens: 1000, outputTokens: 0, reasoningTokens: 0, cachedInputTokens: 0 }, {});
  assert.equal(result, 250);
  assert.ok(Number.isInteger(result));
});

test("estimateRequestTokens counts text, tool payloads and declarations", () => {
  assert.deepEqual(
    estimateRequestTokens({ system: "12345678", messages: [{ role: "user", text: "1234" }], maxOutputTokens: 100 }),
    { input: 3, maxOutput: 100 },
  );
  const tools = [{ name: "t", description: "d", parameters: { type: "object" as const } }];
  const withEverything = estimateRequestTokens({
    system: "",
    messages: [
      { role: "model", text: "", toolCalls: [{ id: "i", name: "ab", args: { a: 1 } }] },
      { role: "tool", toolCallId: "i", name: "ab", result: { ok: true } },
    ],
    tools,
    maxOutputTokens: 100,
    reasoningBudgetTokens: 50,
  });
  const chars = "ab".length + JSON.stringify({ a: 1 }).length + "ab".length + JSON.stringify({ ok: true }).length + JSON.stringify(tools).length;
  assert.deepEqual(withEverything, { input: Math.ceil(chars / 4), maxOutput: 150 });
  assert.equal(estimateRequestTokens({ system: "", messages: [], maxOutputTokens: 0 }).input, 0);
});

test("getAiProvider wires gemini and mock from env", () => {
  assert.equal(getAiProvider({}), null);
  assert.equal(getAiProvider({ GEMINI_API_KEY: "" }), null);
  assert.equal(getAiProvider({ GEMINI_API_KEY: KEY }), null);
  assert.equal(getAiProvider({ SKILLSTITCH_AI_PROVIDER: "gemini", GEMINI_API_KEY: KEY, SKILLSTITCH_GEMINI_PAID_PROJECT_CONFIRMED: "true" })?.id, "gemini");
  assert.equal(getAiProvider({ SKILLSTITCH_AI_PROVIDER: "mock", NODE_ENV: "test" })?.id, "mock");
  assert.equal(getAiProvider({ SKILLSTITCH_AI_PROVIDER: "mock" })?.id, "mock");
  assert.equal(getAiProvider({ SKILLSTITCH_AI_PROVIDER: "mock", NODE_ENV: "production" }), null);
  assert.equal(getAiProvider({ SKILLSTITCH_AI_PROVIDER: "other", GEMINI_API_KEY: KEY }), null);
});

test("minimizes common contact details without removing learning dates and scores", () => {
  assert.equal(
    minimizeAiText("student@example.test / +91 98765 43210 / https://example.test/secret?code=123 / 2026-12-06 / 50/100"),
    "[email removed] / [phone removed] / [link removed] / 2026-12-06 / 50/100",
  );
});
