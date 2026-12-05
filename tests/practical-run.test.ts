import { strict as assert } from "node:assert";
import { test } from "node:test";
import { issuePracticalRunReceipt, verifyPracticalRunReceipt } from "../lib/practicalRunReceipt";
import { practicalRunGrade, SQL_PRACTICAL_VERSION } from "../lib/practicalRun";
import { SPREADSHEET_VERSION } from "../lib/spreadsheetChallenge";

process.env.ML_ASSESSMENT_SECRET = "test-only-practical-receipt-signing-secret";
const owner = "00000000-0000-4000-8000-000000000051";
const other = "00000000-0000-4000-8000-000000000052";
const now = Date.parse("2026-12-05T10:00:00Z");

test("receipts bind saved checks to the learner and grade version", () => {
  const grade = { version: SQL_PRACTICAL_VERSION, checks: [true, false] } as const;
  const token = issuePracticalRunReceipt(owner, { ...grade, checks: [...grade.checks] }, now)!;
  const result = verifyPracticalRunReceipt(token, owner, now)!;
  assert.deepEqual(result.grade, grade);
  assert.equal(result.checkedAt, now);
  assert.equal(verifyPracticalRunReceipt(token, owner, now + 1000)?.id, result.id);
  assert.equal(verifyPracticalRunReceipt(token, other, now), null);
  assert.equal(verifyPracticalRunReceipt(token, owner, now + 7200000), null);
  const [payload, signature] = token.split(".");
  const changed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  changed.grade.checks = [true, true];
  assert.equal(verifyPracticalRunReceipt(Buffer.from(JSON.stringify(changed)).toString("base64url") + "." + signature, owner, now), null);
});

test("a grade must contain the checks for its exercise version", () => {
  assert.equal(practicalRunGrade.safeParse({ version: SPREADSHEET_VERSION, checks: Array(7).fill(true) }).success, true);
  assert.equal(practicalRunGrade.safeParse({ version: SPREADSHEET_VERSION, checks: [true, true] }).success, false);
  assert.equal(practicalRunGrade.safeParse({ version: "unknown-v1", checks: [true, true] }).success, false);
});
