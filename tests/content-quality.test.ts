import assert from "node:assert/strict";
import test from "node:test";
import { aggregateExposures, buildContentQualityPayload, contentQualityStaffGate, countOpenReports, parseTriageStatus, type ExposureRow } from "../lib/contentQuality";

const NOW = Date.parse("2026-12-10T12:00:00Z");
function rows(question: string, n: number, make: (i: number) => Partial<ExposureRow>): ExposureRow[] {
  return Array.from({ length: n }, (_, i) => ({ user_id: `u${i}`, question_id: question, served_at: "2026-12-10T10:00:00Z", answered_at: "2026-12-10T10:00:20Z", selected_index: 0, is_correct: false, ...make(i) }));
}
const stat = (data: ExposureRow[], id: string) => aggregateExposures(data, NOW).find((s) => s.question_id === id)!;

test("aggregates served, answered, abandoned, p_correct, options and median time", () => {
  const data = [
    ...rows("q", 3, (i) => ({ selected_index: i === 0 ? 1 : 2, is_correct: i === 0, answered_at: `2026-12-10T10:00:${10 + i * 10}Z` })),
    { user_id: "x", question_id: "q", served_at: "2026-12-10T08:00:00Z", answered_at: null, selected_index: null, is_correct: null },
    { user_id: "y", question_id: "q", served_at: "2026-12-10T11:30:00Z", answered_at: null, selected_index: null, is_correct: null },
  ];
  const s = stat(data, "q");
  assert.equal(s.served, 5); assert.equal(s.answered, 3); assert.equal(s.abandoned, 1);
  assert.equal(s.p_correct, 0.333); assert.deepEqual(s.option_distribution, { "1": 0.333, "2": 0.667 });
  assert.equal(s.median_response_seconds, 20);
});

test("possible_wrong_key needs n>=30, p<.2 and a distractor >50%", () => {
  const wrong = (n: number) => rows("w", n, (i) => ({ selected_index: i < 20 * n / 30 ? 2 : 0, is_correct: i === 0 }));
  assert.deepEqual(stat(wrong(30), "w").flags, ["possible_wrong_key"]);
  assert.deepEqual(stat(wrong(29), "w").flags, []);
});

test("too_easy and ambiguous thresholds", () => {
  assert.ok(stat(rows("e", 30, (i) => ({ is_correct: i !== 0 })), "e").flags.includes("too_easy")); // 29/30 = .967
  assert.ok(!stat(rows("e", 20, () => ({ is_correct: true })), "e").flags.includes("too_easy"));
  const amb = rows("a", 30, (i) => ({ selected_index: i < 14 ? 0 : i < 28 ? 1 : 2, is_correct: i < 14 }));
  assert.ok(stat(amb, "a").flags.includes("ambiguous"));
  const clear = rows("a", 30, (i) => ({ selected_index: i < 20 ? 0 : 1, is_correct: i < 20 }));
  assert.ok(!stat(clear, "a").flags.includes("ambiguous"));
});

test("repetitive when one learner is served the same question 3+ times", () => {
  const data = rows("r", 3, () => ({ user_id: "same", answered_at: null, selected_index: null, is_correct: null }));
  assert.equal(stat(data, "r").repeat_learners, 1);
  assert.deepEqual(stat(data, "r").flags, ["repetitive"]);
  assert.deepEqual(stat(data.slice(0, 2), "r").flags, []);
});

test("payload never exposes learner identifiers and only flags", () => {
  const data = rows("p", 30, (i) => ({ user_id: `secret-user-${i % 3}`, selected_index: 2, is_correct: false }));
  const reports = [{ id: "rep1", question_id: "p", reason: "incorrect_answer", status: "open", created_at: "2026-12-09T00:00:00Z" }, { id: "rep2", question_id: "p", reason: "unclear", status: "resolved", created_at: "2026-12-09T00:00:00Z" }];
  const payload = buildContentQualityPayload({ coverage: {}, exposures: data, reports, now: NOW });
  const text = JSON.stringify(payload);
  assert.ok(!text.includes("secret-user") && !text.includes("user_id"));
  assert.equal(payload.open_reports.total, 1);
  assert.deepEqual(countOpenReports(reports).by_reason.incorrect_answer.question_ids, ["p"]);
  assert.ok(payload.flagged[0].flags.includes("possible_wrong_key"));
});

test("staff gate admits administrators only; status parser is strict", () => {
  assert.deepEqual(contentQualityStaffGate(null, "admin"), { ok: false, status: 401 });
  assert.deepEqual(contentQualityStaffGate({ id: "1" }, null), { ok: false, status: 403 });
  assert.deepEqual(contentQualityStaffGate({ id: "1" }, "mentor"), { ok: false, status: 403 });
  assert.deepEqual(contentQualityStaffGate({ id: "1" }, "admin"), { ok: true });
  assert.deepEqual(contentQualityStaffGate({ id: "1" }, "super_admin"), { ok: true });
  assert.equal(parseTriageStatus("resolved"), "resolved");
  assert.equal(parseTriageStatus("open"), null);
});
