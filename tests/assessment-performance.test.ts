import assert from "node:assert/strict";
import test from "node:test";
import { summarizeAttempts } from "../lib/assessmentPerformance";

test("performance accuracy weighs every answered question equally", () => {
  assert.deepEqual(summarizeAttempts([
    { correct_count: 1, total_count: 1 },
    { correct_count: 4, total_count: 9 },
    { correct_count: 0, total_count: 0 },
  ]), { completed: 2, correct: 5, questions: 10, accuracy: 50 });
});

test("no completed assessments have no accuracy while genuine zero scores are retained", () => {
  assert.equal(summarizeAttempts([]).accuracy, null);
  assert.equal(summarizeAttempts([{ correct_count: 0, total_count: 5 }]).accuracy, 0);
});
