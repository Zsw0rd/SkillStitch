"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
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

  return <>
    <section className="panel p-5 sm:p-7">
      <h2 className="text-lg font-semibold">Save the active roadmap</h2>
      {active ? <form onSubmit={save} className="mt-3 space-y-3">
        <p className="text-sm text-muted">Currently active <strong className="text-ink">{active}</strong></p>
        <label className="block text-sm font-medium" htmlFor="saved-roadmap-name">Roadmap name</label>
        <div className="flex flex-wrap gap-3">
          <input id="saved-roadmap-name" className="min-h-11 flex-1 rounded-xl border border-line bg-surface px-3 text-sm" value={label} onChange={event => setLabel(event.target.value)} maxLength={80} required aria-describedby="saved-roadmap-hint" />
          <Button type="submit" loading={busy} disabled={!label.trim()}>Save roadmap</Button>
        </div>
        <p id="saved-roadmap-hint" className="text-xs text-muted">Using an existing name updates that saved roadmap.</p>
      </form> : <Link href="/careers" className="secondary-link mt-3">Choose a career direction</Link>}
    </section>
    {message && <p role="status" className="text-sm text-forest">{message}</p>}
    {error && <p role="alert" className="text-sm text-rust">{error}</p>}
    <section className="panel p-5 sm:p-7" aria-labelledby="saved-roadmaps-title">
      <h2 id="saved-roadmaps-title" className="text-lg font-semibold">Your saved roadmaps</h2>
      {roadmaps.length ? <ul className="mt-3 divide-y divide-line">
        {roadmaps.map(roadmap => <li key={roadmap.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div><p className="font-medium">{roadmap.label}</p><p className="text-xs capitalize text-muted">{roadmap.career_level} · {date.format(new Date(roadmap.saved_at))}</p></div>
          <div className="flex flex-wrap gap-2">
            {removing === roadmap.id ? <>
              <Button variant="ghost" disabled={busy} onClick={() => setRemoving(null)}>Keep roadmap</Button>
              <Button variant="soft" disabled={busy} onClick={() => void send({ action: "delete", id: roadmap.id })}>Confirm removal</Button>
            </> : <>
              <Button variant="soft" disabled={busy} onClick={() => void send({ action: "activate", id: roadmap.id })}>Make active</Button>
              <Button variant="ghost" disabled={busy} onClick={() => setRemoving(roadmap.id)} aria-label={`Remove ${roadmap.label}`}>Remove</Button>
            </>}
          </div>
        </li>)}
      </ul> : <p className="mt-3 text-sm text-muted">Your first saved roadmap will appear here.</p>}
    </section>
  </>;
}
