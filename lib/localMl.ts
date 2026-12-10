import { mlServiceUrl } from "@/lib/mlServiceUrl";
import { z } from "zod";

export const localQuestionSchema = z
  .object({
    id: z.string().min(1).max(100),
    prompt: z.string().min(1).max(10000),
    options: z.array(z.string().min(1).max(5000)).min(2).max(6),
    correct_index: z.number().int().min(0).max(5),
    explanation: z.string().max(10000),
    option_feedback: z.array(z.string().min(1).max(1000)).min(2).max(6).optional(),
    skill_id: z.string().uuid(),
    skill_name: z.string().min(1).max(160),
    difficulty: z.number().int().min(1).max(5),
    source_url: z.string().url(),
    family_id: z.string().max(120).optional(),
    version: z.number().int().min(1).optional(),
    option_count: z.number().int().min(2).max(6).optional(),
    objective_id: z.string().max(160).nullable().optional(),
    subskill_id: z.string().max(160).nullable().optional(),
    /** Daily blueprint slot this question filled (LE-B6); "open" = any eligible skill question. */
    slot: z.string().max(20).optional(),
  })
  .refine((q) => q.correct_index < q.options.length && (!q.option_feedback || q.option_feedback.length === q.options.length), "Invalid answer key or feedback");

export type LocalQuestion = z.infer<typeof localQuestionSchema>;
export type LearningSkill = {
  id: string;
  name: string;
  score: number | null;
  target: number;
  importance: number;
};

export class LearningError extends Error {
  constructor(
    message: string,
    public status = 503,
  ) {
    super(message);
  }
}

export const RESOURCE_ASSESSMENT_UNAVAILABLE_MESSAGE = "No resource-specific check is available for this resource. Choose a skill check for broader practice.";

export async function callLocalMl<T>(
  path: "/recommend" | "/assessment" | "/assessment/pool" | "/analyze",
  payload: unknown,
  schema: z.ZodType<T>,
): Promise<T> {
  const token = process.env.ML_SERVICE_TOKEN;
  if (!token)
    throw new LearningError("The learning service is not configured.");
  try {
    const response = await fetch(mlServiceUrl(path), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ML-Token": token },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45000),
      cache: "no-store",
    });
    if (!response.ok) {
      if (response.status === 422) {
        const failure = await response.json().catch(() => null);
        if (failure?.detail?.code === "resource_assessment_unavailable")
          throw new LearningError(RESOURCE_ASSESSMENT_UNAVAILABLE_MESSAGE, 422);
        throw new LearningError(
          "The question bank does not yet cover the selected skills.",
          422,
        );
      }
      console.error("Local ML service status:", response.status);
      throw new LearningError(
        "The learning service is currently unavailable. Please try again.",
      );
    }
    return schema.parse(await response.json());
  } catch (error) {
    if (error instanceof LearningError) throw error;
    console.error(
      "Local ML request failed:",
      error instanceof Error ? error.message : "Unknown error",
    );
    throw new LearningError(
      "The learning service is currently unavailable. Please try again.",
    );
  }
}

export const assessmentResponseSchema = z.object({
  questions: z.array(localQuestionSchema).min(1).max(20),
  difficulty: z.number().int().min(1).max(5),
  difficultyLabel: z.string(),
  model: z.string(),
  unsupported_skills: z.array(z.string()),
  coverage: z.enum(["full", "limited"]).optional(),
  difficulty_fallbacks: z
    .array(z.object({ skill_id: z.string(), requested: z.number().int().min(1).max(5), served: z.number().int().min(1).max(5) }))
    .optional(),
  slot_fill: z.record(z.string(), z.number().int().min(0).max(20)).optional(),
});

/** POST /assessment/pool: one skill, all levels, WITH keys. Server-only (adaptive sessions, D7). */
export const ADAPTIVE_POOL_LIMIT = 60;
export const assessmentPoolResponseSchema = z.object({
  skill_id: z.string().uuid(),
  questions: z.array(localQuestionSchema).min(1).max(ADAPTIVE_POOL_LIMIT),
  levels_available: z.array(z.number().int().min(1).max(5)).max(5),
  coverage: z.enum(["full", "limited"]).optional(),
  model: z.string(),
});
export type AssessmentPoolResponse = z.infer<typeof assessmentPoolResponseSchema>;

export const recommendationResponseSchema = z.object({
  model: z.string(),
  unsupported_skills: z.array(z.string()),
  recommendations: z.array(
    z.object({
      skill_id: z.string().uuid(),
      skill_name: z.string(),
      resources: z
        .array(
          z.object({
            id: z.string(),
            title: z.string(),
            type: z.enum(["course", "book", "project", "tutorial", "practice"]),
            provider: z.string(),
            url: z
              .string()
              .url()
              .refine((url) => url.startsWith("https://")),
            estimated_hours: z.number().nonnegative().nullable(),
            difficulty: z.enum(["beginner", "intermediate", "advanced"]),
            description: z.string(),
            similarity: z.number(),
            source: z.string(),
          }),
        )
        .max(5),
    }),
  ),
});
