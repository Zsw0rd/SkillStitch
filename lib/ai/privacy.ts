/** Operator confirmation is required because a key alone does not prove active billing. */
export function confirmedGeminiKey(env: Record<string, string | undefined> = process.env) {
  if (env.SKILLSTITCH_GEMINI_PAID_PROJECT_CONFIRMED !== "true") return null;
  return env.GEMINI_API_KEY?.trim() || null;
}

/** Remove common direct contact details before provider requests. Names and other
 * sensitive information in free text can still pass through. */
export function minimizeAiText(text: string) {
  return text
    .replace(/\b(?:https?:\/\/|www\.)[^\s<>"']+/gi, "[link removed]")
    .replace(/\b[A-Z0-9._%+\-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email removed]")
    .replace(/(?<![\w-])(?:\+\d{1,3}[ .-]?)?(?:\(\d{2,4}\)[ .-]?)?\d(?:[ .-]?\d){9,13}(?![\w-])/g, "[phone removed]");
}
