import { strict as assert } from "node:assert";
import { test } from "node:test";
import { careerCatalogue } from "../lib/careerCatalog";
import { practicalBrief } from "../lib/practical";
import { PASSPORT_STATUS, passportPracticalEvidence } from "../lib/skillPassport";

const brief = practicalBrief(careerCatalogue.roles[0].id, "intermediate")!;
const submittedAt = "2026-11-08T12:00:00Z";
const submitted = { id: "submission", brief, revision: 2, submitted_at: submittedAt, withdrawn_at: null,
  content: "Private artifact text", links: ["https://example.com/work"], mentor_name: "Private mentor name" };
const review = { submission_id: submitted.id, verdict: "revise" as const, created_at: submittedAt,
  feedback: "Private written feedback", criteria: [{ criterion: 1, judgement: "developing" as const, comment: "Private comment" }] };

test("binds review results to the frozen version and strips private evidence by default", () => {
  const result = passportPracticalEvidence([
    submitted,
    { ...submitted, id: "withdrawn", withdrawn_at: submittedAt },
    { ...submitted, id: "pending", revision: 3 },
  ], [review]);
  assert.equal(result.length, 2);
  assert.equal(result[0].briefVersion, brief.version);
  assert.equal(result[0].rubric[1].criterion, brief.rubric[1]);
  assert.deepEqual(result[0].rubric.map(row => row.judgement), [null, "developing"]);
  assert.deepEqual(result[0].review, { verdict: "revise", reviewedAt: submittedAt });
  assert.equal(result[1].review, null);
  assert.doesNotMatch(JSON.stringify(result), /withdrawn|private/i);
  assert.match(PASSPORT_STATUS, /No accredited qualification/);
});

test("includes the artifact only when requested and keeps every pilot's level-specific version", () => {
  for (const role of careerCatalogue.roles) {
    for (const level of ["foundation", "intermediate"] as const) {
      const original = practicalBrief(role.id, level)!;
      const [item] = passportPracticalEvidence([{ ...submitted, brief: original }], [], true);
      assert.equal(item.career, role.name);
      assert.equal(item.level, level);
      assert.equal(item.deliverable, original.deliverable);
      assert.deepEqual(item.rubric.map(result => result.criterion), original.rubric);
      assert.deepEqual(item.work, { description: submitted.content, links: submitted.links });
    }
  }
});
