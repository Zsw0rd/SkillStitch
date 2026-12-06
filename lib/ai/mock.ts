import { AiProviderError } from "./types";
import type { AiGenerateRequest, AiGenerateResult, AiMessage, AiProvider, AiUsage } from "./types";

type MockEntry = Partial<AiGenerateResult> | AiProviderError;
export type MockScript = Array<MockEntry | ((request: AiGenerateRequest) => MockEntry)>;

const messageChars = (message: AiMessage) => {
  if (message.role === "user") return message.text.length;
  if (message.role === "tool") return JSON.stringify(message.result ?? null).length;
  return message.text.length + (message.toolCalls ? JSON.stringify(message.toolCalls).length : 0);
};

const estimateTokens = (chars: number) => Math.ceil(chars / 4);

export function createMockProvider(script: MockScript): AiProvider & { calls: AiGenerateRequest[] } {
  const queue = [...script];
  const calls: AiGenerateRequest[] = [];
  return {
    id: "mock",
    calls,
    capabilities: () => ({
      toolCalling: true,
      structuredOutput: true,
      reasoningControl: false,
      promptCaching: "none",
      maxInputTokens: 1048576,
      maxOutputTokens: 65536,
    }),
    async generate(request) {
      calls.push(request);
      if (request.signal?.aborted) throw new AiProviderError("cancelled", "Mock request was cancelled");
      const next = queue.shift();
      if (next === undefined) throw new AiProviderError("unavailable", "mock script exhausted");
      const entry = typeof next === "function" ? next(request) : next;
      if (entry instanceof AiProviderError) throw entry;

      const text = entry.text ?? "";
      const toolCalls = entry.toolCalls ?? [];
      const inputChars = request.system.length + request.messages.reduce((sum, message) => sum + messageChars(message), 0);
      const usage: AiUsage = entry.usage ?? {
        inputTokens: estimateTokens(inputChars),
        outputTokens: estimateTokens(text.length),
        reasoningTokens: 0,
        cachedInputTokens: 0,
      };
      return {
        provider: "mock",
        model: request.model,
        ...entry,
        text,
        toolCalls,
        finishReason: entry.finishReason ?? (toolCalls.length ? "tool_calls" : "stop"),
        usage,
        latencyMs: entry.latencyMs ?? 0,
      };
    },
  };
}
