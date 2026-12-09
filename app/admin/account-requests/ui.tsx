"use client";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { DELETION_STATUSES } from "@/lib/account";
import type { AccountRequest } from "@/app/account/ui";

type InboxRequest = AccountRequest & { user_id: string; account_email: string };

export function AccountRequestInbox({ initial, actorId, openOnly }: { initial: InboxRequest[]; actorId: string; openOnly: boolean }) {
  const [rows, setRows] = useState(initial);
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const working = useRef(false);
  async function update(row: InboxRequest, action: "start" | "close") {
    if (working.current) return;
    working.current = true; setBusy(row.id); setError(""); setNotice("");
    try {
      const response = await fetch("/api/account/requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, requestId: row.id, ...(action === "close" ? { resolution: responses[row.id] || "" } : {}) }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "The request could not be updated.");
      setRows(current => current.map(item => item.id === row.id ? { ...item, ...body.request } : item));
      setNotice(action === "start" ? "The request is marked as being reviewed." : "The review response is saved and visible in the account’s privacy page. No account was deleted.");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Please check your connection and refresh."); }
    finally { working.current = false; setBusy(""); }
  }
  const visible = rows.filter(row => !openOnly || ["pending", "in_review"].includes(row.status));
  const statusTone = (status: string) => (status === "pending" ? "warn" : status === "in_review" ? "info" : "good") as "warn" | "info" | "good";
  return (
    <div className="mt-6 space-y-4">
      <p className="text-[13px] text-muted">Up to 100 requests per page. No request emails are sent automatically.</p>
      {error && <p role="alert" className="callout" data-tone="danger">{error}</p>}
      {notice && <p role="status" className="callout" data-tone="success">{notice}</p>}
      {!visible.length && (
        <div className="panel">
          <div className="empty-state"><h3>Nothing to review</h3><p>No requests match this view.</p></div>
        </div>
      )}
      {visible.length > 0 && (
        <div className="panel divided">
          {visible.map(row => (
            <section className="p-5 sm:p-6" key={row.id} aria-labelledby={`request-${row.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 id={`request-${row.id}`} className="break-all text-base font-semibold text-ink">{row.account_email}</h2>
                  <p className="mt-1 text-[13px] leading-6 text-muted">{new Date(row.requested_at).toLocaleString()}<br />Reference: {row.id}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={statusTone(row.status)}>{DELETION_STATUSES[row.status]}</Badge>
                  {row.staff_account && <Badge tone="bad">Staff responsibility transfer required</Badge>}
                </div>
              </div>
              {row.resolution && <p className="mt-4 whitespace-pre-wrap text-sm leading-7">{row.resolution}</p>}
              {["pending", "in_review"].includes(row.status) && (row.user_id === actorId ? (
                <p className="callout mt-5" data-tone="warning">Another administrator must review your own account request. No automatic deletion or role transfer is available.</p>
              ) : (
                <div className="mt-5 space-y-4">
                  {row.status === "pending" && <Button variant="secondary" size="sm" disabled={!!busy} loading={busy === row.id} onClick={() => update(row, "start")}>Start review</Button>}
                  <div className="field">
                    <Label htmlFor={`resolution-${row.id}`}>Response shared with this account</Label>
                    <textarea id={`resolution-${row.id}`} rows={4} minLength={20} maxLength={2000} className="w-full rounded-xl border border-line-strong bg-surface p-3 text-sm leading-6 outline-none focus:border-forest focus-visible:ring-2 focus-visible:ring-forest/20" value={responses[row.id] || ""} onChange={event => setResponses(current => ({ ...current, [row.id]: event.target.value }))} aria-describedby={`resolution-help-${row.id}`} />
                    <p id={`resolution-help-${row.id}`} className="field-hint">Explain the outcome or required next step in at least 20 characters. Do not claim deletion occurred unless it was separately completed and verified.</p>
                  </div>
                  <Button variant="primary" size="sm" disabled={!!busy || (responses[row.id] || "").trim().length < 20} onClick={() => update(row, "close")}>Save response & close review</Button>
                </div>
              ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
