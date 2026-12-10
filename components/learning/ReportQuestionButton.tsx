"use client";

import { useId, useState } from "react";
import { REPORT_REASONS, REPORT_REASON_LABELS, type ReportReason } from "@/lib/questionReports";

export function ReportQuestionButton({ questionId, questionVersion = 1, sessionId }: { questionId: string; questionVersion?: number; sessionId?: string }) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason>("unclear");
  const [details, setDetails] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setState("sending");
    try {
      const response = await fetch("/api/questions/report", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question_id: questionId, question_version: questionVersion, ...(sessionId ? { session_id: sessionId } : {}), reason, ...(details.trim() ? { details: details.trim() } : {}) }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        setState("done");
        setMessage(data.status === "already_reported" ? "You already reported this issue. Thank you." : "Thanks, your report was sent for review.");
      } else { setState("error"); setMessage(data.error || "We couldn't send your report. Please try again."); }
    } catch { setState("error"); setMessage("We couldn't send your report. Please try again."); }
  }

  if (state === "done") return <p className="mt-3 text-[13px] text-muted" role="status">{message}</p>;
  if (!open) return <button type="button" className="section-link mt-3 min-h-[44px]" onClick={() => setOpen(true)} aria-expanded={false}>Report issue<span className="sr-only"> with this question</span></button>;
  return (
    <form onSubmit={submit} className="mt-3 max-w-[65ch] space-y-3 rounded-xl border border-line bg-surface p-4" aria-label="Report a question issue">
      <div className="field">
        <label htmlFor={`${uid}-reason`} className="field-label">What is wrong?</label>
        <select id={`${uid}-reason`} value={reason} onChange={e => setReason(e.target.value as ReportReason)} className="mt-1 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm">
          {REPORT_REASONS.map(r => <option key={r} value={r}>{REPORT_REASON_LABELS[r]}</option>)}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${uid}-details`} className="field-label">Details (optional)</label>
        <textarea id={`${uid}-details`} value={details} maxLength={1000} rows={3} onChange={e => setDetails(e.target.value)} className="mt-1 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm" />
      </div>
      {state === "error" && <p className="field-error" role="alert">{message}</p>}
      <div className="flex gap-3">
        <button type="submit" className="secondary-link" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Send report"}</button>
        <button type="button" className="section-link" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
