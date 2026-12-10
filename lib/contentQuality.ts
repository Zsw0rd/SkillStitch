import { isAdministrator } from "@/lib/auth/staff";

/**
 * Content-quality aggregation over question_exposures (Learning Engine V2).
 *
 * POLICY: everything here produces FLAGS FOR HUMAN REVIEW ONLY. Answer keys,
 * difficulty and eligibility are never changed automatically from learner
 * behaviour; a staff member must review the item and edit the bank/registry.
 *
 * PRIVACY: user ids are used transiently to detect repeat serving and are never
 * part of any returned structure.
 */

export const MIN_SAMPLE = 30;
export const ABANDON_AFTER_MS = 2 * 60 * 60 * 1000;
export const WINDOW_DAYS = 30;
export const ROW_LIMIT = 50_000;
export const REPORT_STATUSES = ["triaged", "resolved", "rejected"] as const;
export type ReportTriageStatus = (typeof REPORT_STATUSES)[number];
export type QuestionFlag = "possible_wrong_key" | "too_easy" | "ambiguous" | "repetitive";

export type ExposureRow = {
  user_id: string;
  question_id: string;
  served_at: string;
  answered_at: string | null;
  selected_index: number | null;
  is_correct: boolean | null;
};

export type QuestionStats = {
  question_id: string;
  served: number;
  answered: number;
  abandoned: number;
  p_correct: number | null;
  option_distribution: Record<string, number>; // share of answered rows with a selection, by option index
  median_response_seconds: number | null;
  repeat_learners: number; // learners served this question 3+ times (count only)
  flags: QuestionFlag[];
};

export type ReportRow = { id: string; question_id: string; reason: string; status: string; created_at: string };

export function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function flagsFor(stats: Pick<QuestionStats, "answered" | "p_correct" | "option_distribution" | "repeat_learners">, correctIndex?: number | null): QuestionFlag[] {
  const flags: QuestionFlag[] = [];
  const shares = Object.entries(stats.option_distribution).map(([index, share]) => ({ index: Number(index), share })).sort((a, b) => b.share - a.share);
  if (stats.answered >= MIN_SAMPLE && stats.p_correct !== null) {
    // Without a known key, the most-chosen option is assumed to be a distractor only when p_correct is this low.
    const topDistractor = shares.find((option) => option.index !== correctIndex);
    if (stats.p_correct < 0.2 && topDistractor && topDistractor.share > 0.5) flags.push("possible_wrong_key");
    if (stats.p_correct > 0.95) flags.push("too_easy");
    if (shares.length >= 2 && shares[0].share > 0.35 && shares[1].share > 0.35) flags.push("ambiguous");
  }
  if (stats.repeat_learners > 0) flags.push("repetitive");
  return flags;
}

export function aggregateExposures(rows: ExposureRow[], now = Date.now()): QuestionStats[] {
  type Acc = { served: number; answered: number; abandoned: number; correct: number; options: Map<number, number>; selected: number; times: number[]; perUser: Map<string, number> };
  const byQuestion = new Map<string, Acc>();
  for (const row of rows) {
    let acc = byQuestion.get(row.question_id);
    if (!acc) byQuestion.set(row.question_id, acc = { served: 0, answered: 0, abandoned: 0, correct: 0, options: new Map(), selected: 0, times: [], perUser: new Map() });
    acc.served += 1;
    acc.perUser.set(row.user_id, (acc.perUser.get(row.user_id) || 0) + 1);
    const served = Date.parse(row.served_at);
    if (!row.answered_at) {
      if (Number.isFinite(served) && now - served > ABANDON_AFTER_MS) acc.abandoned += 1;
      continue;
    }
    acc.answered += 1;
    if (row.is_correct) acc.correct += 1;
    if (typeof row.selected_index === "number" && row.selected_index >= 0) {
      acc.selected += 1;
      acc.options.set(row.selected_index, (acc.options.get(row.selected_index) || 0) + 1);
    }
    const seconds = (Date.parse(row.answered_at) - served) / 1000;
    if (Number.isFinite(seconds) && seconds >= 0) acc.times.push(seconds);
  }
  const output: QuestionStats[] = [];
  for (const [question_id, acc] of byQuestion) {
    const option_distribution: Record<string, number> = {};
    for (const [index, count] of [...acc.options].sort((a, b) => a[0] - b[0])) option_distribution[String(index)] = Math.round((count / acc.selected) * 1000) / 1000;
    const base = {
      question_id, served: acc.served, answered: acc.answered, abandoned: acc.abandoned,
      p_correct: acc.answered ? Math.round((acc.correct / acc.answered) * 1000) / 1000 : null,
      option_distribution,
      median_response_seconds: median(acc.times),
      repeat_learners: [...acc.perUser.values()].filter((count) => count >= 3).length,
    };
    output.push({ ...base, flags: flagsFor(base) });
  }
  return output.sort((a, b) => b.flags.length - a.flags.length || b.served - a.served || a.question_id.localeCompare(b.question_id));
}

export function countOpenReports(rows: ReportRow[]) {
  const byReason: Record<string, { count: number; question_ids: string[] }> = {};
  const open = rows.filter((row) => row.status === "open");
  for (const row of open) {
    const entry = (byReason[row.reason] ||= { count: 0, question_ids: [] });
    entry.count += 1;
    if (!entry.question_ids.includes(row.question_id)) entry.question_ids.push(row.question_id);
  }
  // Report ids and question ids only: no learner ids, emails or free-text details.
  const reports = open.map((row) => ({ id: row.id, question_id: row.question_id, reason: row.reason, created_at: row.created_at }));
  return { total: open.length, by_reason: byReason, reports };
}

/** Pure payload builder for GET /api/admin/content-quality; its output must never contain learner identifiers. */
export function buildContentQualityPayload(input: { coverage: unknown; exposures: ExposureRow[]; reports: ReportRow[]; now?: number; truncated?: boolean }) {
  const now = input.now ?? Date.now();
  const stats = aggregateExposures(input.exposures, now);
  return {
    generated_at: new Date(now).toISOString(),
    window_days: WINDOW_DAYS,
    exposure_rows: input.exposures.length,
    truncated: !!input.truncated,
    coverage: input.coverage,
    questions_with_data: stats.length,
    flagged: stats.filter((row) => row.flags.length > 0).slice(0, 200),
    open_reports: countOpenReports(input.reports),
  };
}

/** Same rule as the migration's public.is_admin() staff policies: administrators only (mentors are excluded). */
export function contentQualityStaffGate(user: { id?: string } | null, adminRole?: string | null): { ok: true } | { ok: false; status: 401 | 403 } {
  if (!user?.id) return { ok: false, status: 401 };
  return isAdministrator(adminRole) ? { ok: true } : { ok: false, status: 403 };
}

export function parseTriageStatus(value: unknown): ReportTriageStatus | null {
  return typeof value === "string" && (REPORT_STATUSES as readonly string[]).includes(value) ? (value as ReportTriageStatus) : null;
}
