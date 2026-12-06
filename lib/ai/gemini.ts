import { AiProviderError } from "./types";
import type {
  AiCapabilities,
  AiFinishReason,
  AiGenerateRequest,
  AiGenerateResult,
  AiJsonSchema,
  AiMessage,
  AiProvider,
  AiToolCall,
  AiUsage,
} from "./types";

const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const MODEL_ID = /^[a-z0-9][a-z0-9.\-]{1,62}$/;
const BLOCKED_FINISH = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"]);
const SYNTHETIC_CALL_ID = /^call_\d+$/;
const MAX_ERROR_CHARS = 200;

type GeminiOptions = { apiKey: string; baseUrl?: string; fetchImpl?: typeof fetch };
type JsonObject = Record<string, unknown>;

const isPlainObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const toCount = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

export function toGeminiSchema(schema: AiJsonSchema): JsonObject {
  const out: JsonObject = { type: schema.type.toUpperCase() };
  if (schema.description !== undefined) out.description = schema.description;
  if (schema.properties) {
    out.properties = Object.fromEntries(Object.entries(schema.properties).map(([key, value]) => [key, toGeminiSchema(value)]));
  }
  if (schema.required) out.required = schema.required;
  if (schema.items) out.items = toGeminiSchema(schema.items);
  if (schema.enum) out.enum = schema.enum;
  if (schema.minimum !== undefined) out.minimum = schema.minimum;
  if (schema.maximum !== undefined) out.maximum = schema.maximum;
  if (schema.maxItems !== undefined) out.maxItems = schema.maxItems;
  if (schema.maxLength !== undefined) out.maxLength = schema.maxLength;
  if (schema.format === "date-time") out.format = "date-time";
  return out;
}

function toContents(messages: AiMessage[]): JsonObject[] {
  const contents: JsonObject[] = [];
  let toolParts: JsonObject[] | null = null;
  for (const message of messages) {
    if (message.role === "tool") {
      const part = {
        functionResponse: {
          name: message.name,
          response: isPlainObject(message.result) ? message.result : { result: message.result },
        },
      };
      if (toolParts) toolParts.push(part);
      else {
        toolParts = [part];
        contents.push({ role: "user", parts: toolParts });
      }
      continue;
    }
    toolParts = null;
    if (message.role === "user") {
      contents.push({ role: "user", parts: [{ text: message.text }] });
      continue;
    }
    const parts: JsonObject[] = [];
    if (message.text) parts.push({ text: message.text });
    for (const call of message.toolCalls ?? []) {
      const part: JsonObject = {
        functionCall: {
          name: call.name,
          args: call.args,
          ...(SYNTHETIC_CALL_ID.test(call.id) ? {} : { id: call.id }),
        },
      };
      if (call.signature) part.thoughtSignature = call.signature;
      parts.push(part);
    }
    if (parts.length) contents.push({ role: "model", parts });
  }
  return contents;
}

function thinkingConfig(model: string, budget: number): JsonObject {
  if (model.startsWith("gemini-2.5")) return { thinkingBudget: budget };
  return { thinkingLevel: budget === 0 ? "minimal" : budget <= 2048 ? "low" : "high" };
}

function buildBody(request: AiGenerateRequest): JsonObject {
  const generationConfig: JsonObject = { maxOutputTokens: request.maxOutputTokens };
  if (request.temperature !== undefined) generationConfig.temperature = request.temperature;
  if (request.reasoningBudgetTokens !== undefined) {
    generationConfig.thinkingConfig = thinkingConfig(request.model, request.reasoningBudgetTokens);
  }
  if (request.responseSchema) {
    generationConfig.responseMimeType = "application/json";
    generationConfig.responseSchema = toGeminiSchema(request.responseSchema);
  }
  const body: JsonObject = {
    systemInstruction: { parts: [{ text: request.system }] },
    contents: toContents(request.messages),
    generationConfig,
  };
  if (request.tools?.length) {
    body.tools = [
      {
        functionDeclarations: request.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: toGeminiSchema(tool.parameters),
        })),
      },
    ];
    if (request.toolChoice) {
      const mode = request.toolChoice === "none" ? "NONE" : request.toolChoice === "required" ? "ANY" : "AUTO";
      body.toolConfig = { functionCallingConfig: { mode } };
    }
  }
  return body;
}

function parseUsage(raw: unknown): AiUsage {
  const meta = isPlainObject(raw) ? raw : {};
  return {
    inputTokens: toCount(meta.promptTokenCount),
    outputTokens: toCount(meta.candidatesTokenCount),
    reasoningTokens: toCount(meta.thoughtsTokenCount),
    cachedInputTokens: toCount(meta.cachedContentTokenCount),
  };
}

function parseJsonText(text: string): unknown {
  const fenced = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/i.exec(text);
  return JSON.parse(fenced ? fenced[1] : text);
}

function statusKind(status: number) {
  if (status === 429) return "rate_limited" as const;
  if (status >= 500 && status <= 599) return "unavailable" as const;
  if (status === 401 || status === 403 || status === 404) return "config" as const;
  return "invalid_request" as const;
}

function toResult(raw: unknown, request: AiGenerateRequest, latencyMs: number): AiGenerateResult {
  if (!isPlainObject(raw)) throw new AiProviderError("invalid_response", "Gemini returned a non-object response");
  const usage = parseUsage(raw.usageMetadata);
  const feedback = isPlainObject(raw.promptFeedback) ? raw.promptFeedback : {};
  if (typeof feedback.blockReason === "string") {
    throw new AiProviderError("blocked", `Gemini blocked the prompt (${feedback.blockReason})`, { usage });
  }
  const candidate = Array.isArray(raw.candidates) && isPlainObject(raw.candidates[0]) ? raw.candidates[0] : null;
  if (!candidate) throw new AiProviderError("invalid_response", "Gemini returned no candidates", { usage });
  const finish = typeof candidate.finishReason === "string" ? candidate.finishReason : undefined;
  if (finish && BLOCKED_FINISH.has(finish)) {
    throw new AiProviderError("blocked", `Gemini blocked the response (${finish})`, { usage });
  }

  const content = isPlainObject(candidate.content) ? candidate.content : {};
  const parts = Array.isArray(content.parts) ? content.parts : [];
  let text = "";
  const toolCalls: AiToolCall[] = [];
  for (const part of parts) {
    if (!isPlainObject(part)) continue;
    if (isPlainObject(part.functionCall) && typeof part.functionCall.name === "string") {
      const call = part.functionCall;
      toolCalls.push({
        id: typeof call.id === "string" && call.id ? call.id : `call_${toolCalls.length}`,
        name: call.name as string,
        args: call.args ?? {},
        signature: typeof part.thoughtSignature === "string" ? part.thoughtSignature : undefined,
      });
    } else if (typeof part.text === "string" && part.thought !== true) {
      text += part.text;
    }
  }

  let finishReason: AiFinishReason = finish === "STOP" ? "stop" : finish === "MAX_TOKENS" ? "max_tokens" : "other";
  if (toolCalls.length && finishReason !== "max_tokens") finishReason = "tool_calls";

  const result: AiGenerateResult = {
    provider: "gemini",
    model: request.model,
    text,
    toolCalls,
    finishReason,
    usage,
    latencyMs,
  };
  if (request.responseSchema && !(toolCalls.length && !text.trim())) {
    try {
      result.json = parseJsonText(text);
    } catch (cause) {
      throw new AiProviderError("invalid_response", "Gemini returned JSON that could not be parsed", { usage, cause });
    }
  }
  return result;
}

export function createGeminiProvider(options: GeminiOptions): AiProvider {
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const redact = (message: string) => {
    let clean = message.replace(/AIza[0-9A-Za-z_-]{20,}/g, "[redacted]");
    if (options.apiKey) clean = clean.split(options.apiKey).join("[redacted]");
    return clean.length > MAX_ERROR_CHARS ? `${clean.slice(0, MAX_ERROR_CHARS)}…` : clean;
  };

  async function httpError(response: Response): Promise<AiProviderError> {
    let detail = "";
    try {
      const body: unknown = JSON.parse(await response.text());
      const error = isPlainObject(body) && isPlainObject(body.error) ? body.error : null;
      if (error && typeof error.message === "string") detail = redact(error.message);
    } catch {
      // Body is not JSON or could not be read; the status alone is enough.
    }
    const message = `Gemini request failed with status ${response.status}${detail ? `: ${detail}` : ""}`;
    return new AiProviderError(statusKind(response.status), message, { status: response.status });
  }

  return {
    id: "gemini",
    capabilities(): AiCapabilities {
      return {
        toolCalling: true,
        structuredOutput: true,
        reasoningControl: true,
        promptCaching: "implicit",
        maxInputTokens: 1048576,
        maxOutputTokens: 65536,
      };
    },
    async generate(request) {
      if (!MODEL_ID.test(request.model)) throw new AiProviderError("config", "Invalid Gemini model id");
      if (!options.apiKey) throw new AiProviderError("config", "Gemini API key is not configured");
      if (request.signal?.aborted) throw new AiProviderError("cancelled", "Gemini request was cancelled");

      const timeout = AbortSignal.timeout(request.timeoutMs);
      const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
      const started = performance.now();
      try {
        const response = await fetchImpl(`${baseUrl}/models/${encodeURIComponent(request.model)}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": options.apiKey },
          body: JSON.stringify(buildBody(request)),
          signal,
        });
        if (!response.ok) throw await httpError(response);
        let raw: unknown;
        try {
          raw = await response.json();
        } catch (cause) {
          if (signal.aborted) throw cause;
          throw new AiProviderError("invalid_response", "Gemini returned a non-JSON response", { cause });
        }
        return toResult(raw, request, performance.now() - started);
      } catch (error) {
        if (error instanceof AiProviderError) throw error;
        if (request.signal?.aborted) throw new AiProviderError("cancelled", "Gemini request was cancelled", { cause: error });
        if (timeout.aborted) {
          throw new AiProviderError("timeout", `Gemini request timed out after ${request.timeoutMs}ms`, { cause: error });
        }
        if (error instanceof TypeError) {
          throw new AiProviderError("unavailable", "Gemini request failed before a response was received", { cause: error });
        }
        const detail = error instanceof Error ? redact(error.message) : "unknown error";
        throw new AiProviderError("unavailable", `Unexpected Gemini adapter error: ${detail}`, { cause: error });
      }
    },
  };
}
