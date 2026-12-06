/**
 * Model-independent AI provider contract. Core agent logic depends only on this file;
 * provider adapters (Gemini, mock, future providers) translate to and from it.
 */

export type AiRole = "user" | "model" | "tool";

/** `signature` is an opaque provider token (e.g. Gemini thought signature) that must be echoed back on later turns. */
export type AiToolCall = { id: string; name: string; args: unknown; signature?: string };

export type AiMessage =
  | { role: "user"; text: string }
  | { role: "model"; text: string; toolCalls?: AiToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; result: unknown };

/** JSON Schema subset accepted by every provider (object/array/string/number/integer/boolean, enum, required, description). */
export type AiJsonSchema = {
  type: "object" | "array" | "string" | "number" | "integer" | "boolean";
  description?: string;
  properties?: Record<string, AiJsonSchema>;
  required?: string[];
  items?: AiJsonSchema;
  enum?: string[];
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  maxItems?: number;
  format?: "date" | "date-time";
};

export type AiToolDeclaration = { name: string; description: string; parameters: AiJsonSchema };

export type AiGenerateRequest = {
  model: string;
  /** Static instructions first so providers with prefix caching can reuse them. */
  system: string;
  messages: AiMessage[];
  tools?: AiToolDeclaration[];
  /** "auto" lets the model answer or call tools; "none" disables tools; "required" forces a call. */
  toolChoice?: "auto" | "none" | "required";
  /** When set, the provider must return JSON conforming to this schema in `json`. */
  responseSchema?: AiJsonSchema;
  maxOutputTokens: number;
  temperature?: number;
  /** Upper bound on provider-side reasoning tokens where supported; 0 disables thinking. */
  reasoningBudgetTokens?: number;
  timeoutMs: number;
  signal?: AbortSignal;
};

export type AiUsage = {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cachedInputTokens: number;
};

export type AiFinishReason = "stop" | "tool_calls" | "max_tokens" | "safety" | "other";

export type AiGenerateResult = {
  provider: string;
  model: string;
  text: string;
  json?: unknown;
  toolCalls: AiToolCall[];
  finishReason: AiFinishReason;
  usage: AiUsage;
  latencyMs: number;
};

export type AiCapabilities = {
  toolCalling: boolean;
  structuredOutput: boolean;
  reasoningControl: boolean;
  promptCaching: "implicit" | "explicit" | "none";
  maxInputTokens: number;
  maxOutputTokens: number;
};

export type AiErrorKind =
  | "config"          // missing key / unknown model; not retryable
  | "timeout"
  | "cancelled"
  | "rate_limited"    // provider 429 / quota
  | "unavailable"     // provider 5xx / network
  | "invalid_request" // provider 400
  | "invalid_response"// unparsable / schema mismatch
  | "blocked";        // safety block

export class AiProviderError extends Error {
  readonly kind: AiErrorKind;
  readonly retryable: boolean;
  readonly status?: number;
  /** Usage consumed before the failure, when the provider reported it. */
  readonly usage?: AiUsage;

  constructor(kind: AiErrorKind, message: string, options: { status?: number; usage?: AiUsage; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = "AiProviderError";
    this.kind = kind;
    this.retryable = kind === "timeout" || kind === "rate_limited" || kind === "unavailable";
    this.status = options.status;
    this.usage = options.usage;
  }
}

export interface AiProvider {
  readonly id: string;
  capabilities(model: string): AiCapabilities;
  /** Must never throw anything other than AiProviderError. Must honour timeoutMs and signal. */
  generate(request: AiGenerateRequest): Promise<AiGenerateResult>;
}

export const emptyUsage = (): AiUsage => ({ inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedInputTokens: 0 });
