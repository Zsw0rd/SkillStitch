import { strict as assert } from "node:assert";
import { test } from "node:test";
import { careerCatalogue } from "../lib/careerCatalog";
import { analyzeJobPosting, type JobSkill } from "../lib/jobGap";

const skills: JobSkill[] = careerCatalogue.skills.map(skill => ({
  id: skill.id, key: skill.key, name: skill.name, score: null, assessedAt: null, onRoadmap: false,
}));

test("uses qualifications and responsibilities across career families, including unmapped requirements", () => {
  const posting = `Junior React Developer

About us
We use AWS, but this role belongs to a different team.

Minimum qualifications:
• SQL (PostgreSQL) and Excel pivot tables
• Airtable
• A bachelor's degree or equivalent experience
• Python experience is not required

Responsibilities:
Write API documentation for entry-level onboarding.

Preferred qualifications:
• Tableau and React Native
• Git is a plus
Benefits:
Linux laptop and free training.`;
  const result = analyzeJobPosting(posting, skills);
  const matched = new Map(result.items.map(item => [item.skill.key, item]));
  assert.equal(matched.get("sql")?.priority, "Required");
  assert.equal(matched.get("spreadsheets")?.priority, "Required");
  assert.equal(matched.get("technical-writing")?.priority, "Required");
  assert.equal(matched.get("visualization")?.priority, "Preferred");
  assert.equal(matched.get("mobile")?.priority, "Preferred");
  assert.equal(matched.has("react"), false);
  for (const key of ["cloud", "api", "python", "linux"]) assert.equal(matched.has(key), false, key);
  for (const text of ["Airtable", "degree", "pivot tables"]) assert.ok(result.manual.some(line => line.text.includes(text)), text);
});

test("preserves alternatives, zero scores and stronger requirements in the preparation order", () => {
  const posting = `Required: SQL or Python
Must have Git
Git is preferred for a second project
Preferred: Power BI`;
  const evidence = skills.map(skill => skill.key === "sql" ? { ...skill, score: 0 } : skill);
  const result = analyzeJobPosting(posting, evidence);
  assert.deepEqual(result.items.map(item => [item.skill.key, item.priority, item.alternative, item.skill.score]), [
    ["git", "Required", false, null], ["python", "Required", true, null],
    ["sql", "Required", true, 0], ["visualization", "Preferred", false, null],
  ]);
  assert.equal(result.manual[0].text, "SQL or Python");
  assert.equal(result.items[0].quotes.length, 2);
});

test("finds every canonical skill and abstains on unsupported tooling", () => {
  for (const skill of skills) {
    assert.ok(analyzeJobPosting(`Required: ${skill.name}`, skills).items.some(item => item.skill.key === skill.key), skill.name);
  }
  const result = analyzeJobPosting("Responsibilities:\n- Design circuit-board layouts in KiCad.", skills);
  assert.deepEqual(result.items, []);
  assert.equal(result.manual.length, 1);
});
