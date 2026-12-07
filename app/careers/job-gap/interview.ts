import type { analyzeJobPosting } from "@/lib/jobGap";

type InterviewQuestion = { title: string; prompt: string; checks: string[] };

export type InterviewPractice = {
  roleName: string;
  hasCareer: boolean;
  skillName?: string;
  scenario: InterviewQuestion;
};

export function interviewQuestions(
  practice: InterviewPractice,
  matches: ReturnType<typeof analyzeJobPosting>["items"],
) {
  const postingSkill = matches.find(match => !match.alternative)?.skill.name;
  const evidenceSkill = postingSkill ?? practice.skillName ?? "a skill from your roadmap";
  return {
    postingSkill,
    questions: [
      practice.scenario,
      {
        title: "Evidence from your own work",
        prompt: `Walk through a project where you used ${evidenceSkill}. What did you personally do, what changed, and how did you check the outcome?`,
        checks: [
          "Name the goal and your own responsibility.",
          "Explain a choice or trade-off you made.",
          "Give evidence of the result and one thing you would improve.",
        ],
      },
      {
        title: "Responding to feedback",
        prompt: "A reviewer says your deliverable meets the basic brief but cannot be verified. What would you change, and how would you show that the revision worked?",
        checks: [
          "Clarify what the reviewer needs to verify.",
          "Describe a specific revision and a reproducible check.",
          "Explain the result and any remaining limitation.",
        ],
      },
    ],
  };
}
