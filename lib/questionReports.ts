import { z } from "zod";
import type { MasteryFlag } from "./learningEngine/flags";

export const REPORT_REASONS = ["incorrect_answer", "multiple_valid", "unclear", "outdated", "irrelevant", "wrong_difficulty", "repetitive"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  incorrect_answer: "The marked answer is wrong",
  multiple_valid: "More than one answer is valid",
  unclear: "The question is unclear",
  outdated: "The content is outdated",
  irrelevant: "Not relevant to this skill",
  wrong_difficulty: "The difficulty seems off",
  repetitive: "I keep seeing this question",
};

export const reportBodySchema = z.object({
  question_id: z.string().min(1).max(100),
  question_version: z.number().int().min(1).default(1),
  session_id: z.string().uuid().optional(),
  reason: z.enum(REPORT_REASONS),
  details: z.string().trim().max(1000).optional().transform(v => (v ? v : undefined)),
});
export type ReportBody = z.infer<typeof reportBodySchema>;

/** Flag gate for the profile route: off -> not found, shadow/on -> served with a mode. */
export function profileGate(flag: MasteryFlag): { allowed: false } | { allowed: true; mode: "shadow" | "on" } {
  return flag === "off" ? { allowed: false } : { allowed: true, mode: flag };
}
