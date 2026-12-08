import { strict as assert } from "node:assert";
import { test } from "node:test";
import { interviewQuestions, type InterviewPractice } from "../app/(learner)/careers/job-gap/interview";
import { analyzeJobPosting, type JobSkill } from "../lib/jobGap";

const practice: InterviewPractice = {
  roleName: "Data Analyst",
  hasCareer: true,
  skillName: "Data Visualization",
  scenario: { title: "Prepare a report", prompt: "Check the figures before sharing them.", checks: ["Explain the checks."] },
};

const skills: JobSkill[] = [["sql", "SQL Fundamentals"], ["python", "Python Basics"], ["git", "Git"]]
  .map(([key, name]) => ({ id: key, key, name, score: null, assessedAt: null, onRoadmap: true }));

test("job preparation uses the strongest confirmed match in the evidence question", () => {
  const posting = "Required: SQL or Python\nMust have Git\nInternal posting text.";
  const { items } = analyzeJobPosting(posting, skills);
  const rehearsal = interviewQuestions(practice, items);

  assert.equal(rehearsal.postingSkill, "Git");
  assert.match(rehearsal.questions[1].prompt, /used Git/);
  assert.doesNotMatch(rehearsal.questions[1].prompt, /Internal posting text/);
  assert.deepEqual(rehearsal.questions[0], practice.scenario);
  assert.equal(rehearsal.questions.length, 3);
  assert.ok(rehearsal.questions.every(question => question.checks.length > 0));
});

test("job preparation uses the career fallback for empty or ambiguous matches", () => {
  for (const posting of ["", "Required: SQL or Python"]) {
    const { items } = analyzeJobPosting(posting, skills);
    const rehearsal = interviewQuestions(practice, items);

    assert.equal(rehearsal.postingSkill, undefined);
    assert.match(rehearsal.questions[1].prompt, /used Data Visualization/);
  }
  const genericRehearsal = interviewQuestions({ ...practice, skillName: undefined }, []);
  assert.match(genericRehearsal.questions[1].prompt, /used a skill from your roadmap/);
});
