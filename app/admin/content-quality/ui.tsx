"use client";
import { Fragment, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

type Row = { bank: number[]; approved: number[]; machine_verified: number[]; machine_reviewed_provisional: number[]; human_reviewed: number[]; mapping_review_flags: number };
type Coverage = {
  taxonomy_version: string;
  release_targets: { beta_approved_min: number; beta_approved_max: number; note: string };
  totals: Row & { bank_eligible: number; bank_excluded: number; bank_unmapped: number; bank_objective_served?: number; approved_generated: number };
  empty_subskills: { topic: string; id: string; name: string }[];
  topics: Record<string, Row & { subskills: Record<string, Row & { name: string }> }>;
};
type Live = {
  generated_at: string; window_days: number; exposure_rows: number; truncated: boolean;
  flagged: { question_id: string; served: number; answered: number; abandoned: number; p_correct: number | null; median_response_seconds: number | null; flags: string[]; option_distribution: Record<string, number> }[];
  open_reports: { total: number; by_reason: Record<string, { count: number; question_ids: string[] }>; reports: { id: string; question_id: string; reason: string; created_at: string }[] };
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const flagLabel: Record<string, string> = { possible_wrong_key: "Possible wrong key", too_easy: "Too easy", ambiguous: "Ambiguous", repetitive: "Repetitive" };

function Levels({ row }: { row: Row }) {
  return (
    <>
      {[0, 1, 2, 3, 4].map((i) => {
        const total = row.bank[i] + row.approved[i];
        const tone = total === 0 ? "bg-peach text-rust" : total < 10 ? "bg-[#f6ecd6] text-[#7a4f0f]" : "bg-sage-soft text-forest";
        return (
          <td key={i} className={`px-2 py-1.5 text-center tabular-nums ${tone}`} title={`Level ${i + 1}: ${row.bank[i]} bank, ${row.approved[i]} approved generated`}>
            {row.bank[i]}
            {row.approved[i] > 0 && <span className="ml-1 text-[11px] font-semibold">+{row.approved[i]}</span>}
            <span className="sr-only"> at level {i + 1}: {row.bank[i]} bank and {row.approved[i]} approved generated{total === 0 ? ", empty" : ""}</span>
          </td>
        );
      })}
    </>
  );
}

export function ContentQualityView({ coverage }: { coverage: Coverage }) {
  const [open, setOpen] = useState<string | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  async function load() {
    const response = await fetch("/api/admin/content-quality", { cache: "no-store" });
    if (!response.ok) { setError("Live data could not be loaded."); return; }
    setError(""); setLive(await response.json());
  }
  useEffect(() => { void load(); }, []);

  async function triage(id: string, status: "triaged" | "resolved" | "rejected") {
    setBusy(id);
    const response = await fetch(`/api/admin/question-reports/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
    setBusy("");
    if (!response.ok) { setError("The report could not be updated."); return; }
    await load();
  }

  const totals = coverage.totals;
  const approved = sum(totals.approved);
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><h2 className="text-lg font-semibold">Release targets</h2></CardHeader>
        <CardContent className="space-y-2 pt-3 text-sm">
          <p>Approved generated items: <strong>{approved}</strong> of the beta target of {coverage.release_targets.beta_approved_min.toLocaleString()}–{coverage.release_targets.beta_approved_max.toLocaleString()}. {coverage.release_targets.note}</p>
          <p>Eligible bank questions (reported separately, quality exclusions removed): <strong>{totals.bank_eligible}</strong> ({totals.bank.map((n, i) => `L${i + 1} ${n}`).join(", ")}). Excluded: {totals.bank_excluded}. Mapping needs review: {totals.mapping_review_flags}. Subskill placement uses the unreviewed embedding map as an estimate; {totals.bank_objective_served ?? 0} bank questions carry a served objective (reviewed, or model-labelled at confidence 0.8 or higher) as evidence.</p>
          <p className="flex flex-wrap gap-2">
            <Badge tone="good">machine_verified {sum(totals.machine_verified)}: executed or deterministically checked</Badge>
            <Badge tone="warn">machine_reviewed_provisional {sum(totals.machine_reviewed_provisional)}: model-reviewed, no execution</Badge>
            <Badge tone="info">human_reviewed {sum(totals.human_reviewed)}: specialist signed off</Badge>
          </p>
          <p className="text-muted">Generated items count toward targets only when approved. Taxonomy {coverage.taxonomy_version}. {coverage.empty_subskills.length} subskills have no questions: {coverage.empty_subskills.map((s) => s.id).join(", ") || "none"}.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><h2 className="text-lg font-semibold">Coverage by topic and level</h2><p className="text-sm text-muted">Each cell shows eligible bank questions, plus approved generated items after the plus sign. Red cells are empty.</p></CardHeader>
        <CardContent className="overflow-x-auto pt-3">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-muted"><th className="py-1.5">Topic</th>{[1, 2, 3, 4, 5].map((l) => <th key={l} className="px-2 text-center">L{l}</th>)}<th className="px-2 text-right">Review flags</th></tr></thead>
            <tbody>
              {Object.entries(coverage.topics).map(([topic, row]) => (
                <Fragment key={topic}>
                  <tr className="border-t border-line">
                    <th className="py-1.5 text-left font-medium"><button type="button" className="underline-offset-2 hover:underline" aria-expanded={open === topic} onClick={() => setOpen(open === topic ? null : topic)}>{open === topic ? "Hide" : "Show"} {topic}</button></th>
                    <Levels row={row} /><td className="px-2 text-right tabular-nums">{row.mapping_review_flags}</td>
                  </tr>
                  {open === topic && Object.entries(row.subskills).map(([id, sub]) => (
                    <tr key={id} className="border-t border-line/60 text-[13px]">
                      <td className="py-1 pl-5">{sub.name} <span className="text-muted">{id}</span></td><Levels row={sub} /><td className="px-2 text-right tabular-nums">{sub.mapping_review_flags}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {error && <p role="alert" className="text-sm text-rust">{error}</p>}

      <Card>
        <CardHeader><h2 className="text-lg font-semibold">Flagged questions</h2><p className="text-sm text-muted">Review only. Nothing here edits a key. {live ? `Last ${live.window_days} days, ${live.exposure_rows} exposures${live.truncated ? " (truncated at the row limit)" : ""}.` : "Loading."}</p></CardHeader>
        <CardContent className="overflow-x-auto pt-3">
          {live && live.flagged.length === 0 ? <p className="text-sm text-muted">No questions are flagged yet. Flags need at least 30 answers.</p> : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-muted"><th className="py-1.5">Question</th><th>Flags</th><th className="text-right">Served</th><th className="text-right">Answered</th><th className="text-right">Abandoned</th><th className="text-right">Correct</th><th className="text-right">Median s</th></tr></thead>
              <tbody>{(live?.flagged || []).map((q) => (
                <tr key={q.question_id} className="border-t border-line">
                  <td className="py-1.5 font-mono text-[12px]">{q.question_id}</td>
                  <td className="space-x-1">{q.flags.map((f) => <Badge key={f} tone={f === "possible_wrong_key" ? "bad" : "warn"}>{flagLabel[f] || f}</Badge>)}</td>
                  <td className="text-right tabular-nums">{q.served}</td><td className="text-right tabular-nums">{q.answered}</td><td className="text-right tabular-nums">{q.abandoned}</td>
                  <td className="text-right tabular-nums">{q.p_correct === null ? "n/a" : `${Math.round(q.p_correct * 100)}%`}</td>
                  <td className="text-right tabular-nums">{q.median_response_seconds === null ? "n/a" : Math.round(q.median_response_seconds)}</td>
                </tr>))}</tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><h2 className="text-lg font-semibold">Open learner reports</h2><p className="text-sm text-muted">{live ? `${live.open_reports.total} open. ` : ""}{live ? Object.entries(live.open_reports.by_reason).map(([reason, v]) => `${reason.replace(/_/g, " ")} ${v.count}`).join(", ") : ""}</p></CardHeader>
        <CardContent className="pt-3">
          {live && live.open_reports.reports.length === 0 && <p className="text-sm text-muted">No open reports.</p>}
          <ul className="divide-y divide-line">
            {(live?.open_reports.reports || []).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span><span className="font-mono text-[12px]">{r.question_id}</span> <Badge>{r.reason.replace(/_/g, " ")}</Badge> <span className="text-muted">{new Date(r.created_at).toLocaleDateString()}</span></span>
                <span className="flex gap-2">
                  {(["triaged", "resolved", "rejected"] as const).map((s) => <Button key={s} size="sm" variant="soft" disabled={busy === r.id} onClick={() => triage(r.id, s)} aria-label={`Mark report on ${r.question_id} as ${s}`}>{s === "triaged" ? "Triage" : s === "resolved" ? "Resolve" : "Reject"}</Button>)}
                </span>
              </li>))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
