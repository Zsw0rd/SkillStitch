import { createGeminiProvider } from "./gemini";
import { createMockProvider } from "./mock";
import type { AiProvider } from "./types";
import { confirmedGeminiKey } from "./privacy";

export * from "./types";
export * from "./router";
export { createGeminiProvider, toGeminiSchema } from "./gemini";
export { createMockProvider } from "./mock";

export function getAiProvider(env: Record<string, string | undefined> = process.env): AiProvider | null {
  const id = env.SKILLSTITCH_AI_PROVIDER?.trim() || "gemini";
  if (id === "mock") return env.NODE_ENV !== "production" ? createMockProvider([]) : null;
  if (id !== "gemini") return null;
  const apiKey = confirmedGeminiKey(env);
  return apiKey ? createGeminiProvider({ apiKey }) : null;
}
