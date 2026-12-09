"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AlertCircle, Bookmark, Check, Map as MapIcon, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

type Roadmap = { id: string; label: string; career_level: string; saved_at: string };
type Command = { action: "save"; label: string } | { action: "activate" | "delete"; id: string };
const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });

export function SavedRoadmaps({ active, roadmaps }: { active: string | null; roadmaps: Roadmap[] }) {
  const router = useRouter();
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);

  async function send(command: Command) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/roadmap/saved", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not update your roadmaps.");
      if (command.action === "activate") {
        router.push("/roadmap");
        router.refresh();
        return;
      }
      if (command.action === "save") setLabel("");
      setRemoving(null);
      setMessage(command.action === "save" ? "Roadmap saved." : "Saved roadmap removed.");
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !label.trim()) return;
    void send({ action: "save", label });
  }

  return <div className="space-y-8">
    <section className="panel p-5 sm:p-6" aria-labelledby="save-active-title">
      <div className="flex items-start gap-4">
        <span className="icon-tile shrink-0"><MapIcon size={18} aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <h2 id="save-active-title" className="section-title">Save the active roadmap</h2>
          {active ? <p className="mt-1 text-sm text-muted">Currently active <strong className="font-semibold text-ink">{active}</strong></p> : <p className="mt-1 text-sm text-muted">Pick a career direction to start a roadmap you can save.</p>}
        </div>
      </div>
      {active ? <form onSubmit={save} className="field mt-5 sm:pl-14">
        <label className="field-label" htmlFor="saved-roadmap-name">Roadmap name</label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input id="saved-roadmap-name" className="min-h-11 min-w-0 flex-1 rounded-xl border border-line-strong bg-surface px-3.5 text-[15px] transition-colors hover:border-ink/30" value={label} onChange={event => setLabel(event.target.value)} maxLength={80} required aria-describedby="saved-roadmap-hint" placeholder="For example, Analyst plan for spring" />
          <Button type="submit" loading={busy} disabled={!label.trim()}>Save roadmap</Button>
        </div>
        <p id="saved-roadmap-hint" className="field-hint">Using an existing name updates that saved roadmap.</p>
      </form> : <Link href="/careers" className="secondary-link mt-5 sm:ml-14">Choose a career direction</Link>}
    </section>
    {message && <p role="status" className="callout" data-tone="success"><Check size={16} className="mt-1 shrink-0" aria-hidden="true" />{message}</p>}
    {error && <p role="alert" className="callout" data-tone="danger"><AlertCircle size={16} className="mt-1 shrink-0" aria-hidden="true" />{error}</p>}
    <section aria-labelledby="saved-roadmaps-title">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="saved-roadmaps-title" className="section-title">Your saved roadmaps</h2>
        {roadmaps.length > 0 && <span className="text-[13px] text-muted tabular-nums">{roadmaps.length} saved</span>}
      </div>
      {roadmaps.length ? <ul className="panel divided mt-4 overflow-hidden">
        {roadmaps.map(roadmap => <li key={roadmap.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="min-w-0">
            <p className="text-[15px] font-semibold text-ink">{roadmap.label}</p>
            <p className="mt-0.5 text-[13px] text-muted"><span className="capitalize">{roadmap.career_level}</span> level · Saved {date.format(new Date(roadmap.saved_at))}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {removing === roadmap.id ? <>
              <span className="mr-1 text-[13px] text-muted" id={`remove-${roadmap.id}`}>Remove this saved roadmap?</span>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => setRemoving(null)}>Keep roadmap</Button>
              <Button variant="danger" size="sm" disabled={busy} onClick={() => void send({ action: "delete", id: roadmap.id })} aria-describedby={`remove-${roadmap.id}`}>Confirm removal</Button>
            </> : <>
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => void send({ action: "activate", id: roadmap.id })}>Make active</Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => setRemoving(roadmap.id)} aria-label={`Remove ${roadmap.label}`}><Trash2 size={14} aria-hidden="true" />Remove</Button>
            </>}
          </div>
        </li>)}
      </ul> : <div className="panel-quiet mt-4 empty-state max-w-none py-10">
        <span className="icon-tile"><Bookmark size={18} aria-hidden="true" /></span>
        <p>Your first saved roadmap will appear here.</p>
      </div>}
    </section>
  </div>;
}
