export type MasteryFlag = "off" | "shadow" | "on";
export type LearningFlags = {
  exposure: boolean; selection: boolean; mastery: MasteryFlag; adaptive: boolean; plan: boolean; reports: boolean;
};
type Env = Record<string, string | undefined>;

const truthy = (v: string | undefined) => ["1", "true", "on"].includes((v ?? "").trim().toLowerCase());

/** D13: all flags default off. */
export function learningFlags(env: Env = process.env): LearningFlags {
  const m = (env.LEARNING_V2_MASTERY ?? "").trim().toLowerCase();
  return {
    exposure: truthy(env.LEARNING_V2_EXPOSURE),
    selection: truthy(env.LEARNING_V2_SELECTION),
    mastery: m === "shadow" ? "shadow" : truthy(m) ? "on" : "off",
    adaptive: truthy(env.LEARNING_V2_ADAPTIVE),
    plan: truthy(env.LEARNING_V2_PLAN),
    reports: truthy(env.LEARNING_V2_REPORTS),
  };
}
