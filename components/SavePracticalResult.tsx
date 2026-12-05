"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export function SavePracticalResult({ receipt }: { receipt: string | null }) {
  const saving = useRef(false);
  const [state, setState] = useState<"ready" | "saving" | "saved">("ready");
  const [error, setError] = useState("");

  async function save() {
    if (!receipt || saving.current) return;
    saving.current = true;
    setState("saving");
    setError("");
    try {
      const response = await fetch("/api/practical/results", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ receipt }),
        signal: AbortSignal.timeout(12000),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save your result.");
      setState("saved");
    } catch (issue) {
      setError(issue instanceof Error && issue.name !== "TimeoutError" ? issue.message : "Could not confirm your save. Try again.");
      setState("ready");
    } finally {
      saving.current = false;
    }
  }

  if (!receipt) return <p className="mt-4 text-sm text-muted">Result saving is unavailable.</p>;
  return <div className="mt-4 rounded-xl border border-line bg-paper-soft p-3 text-sm">
    {state === "saved" ? <>
      <p role="status" className="font-semibold text-forest">Saved to your Skill Passport.</p>
      <Link href="/skill-passport#passport-executables" prefetch={false} className="section-link mt-2">View saved result</Link>
    </> : <>
      <p id="practical-saving-scope" className="mb-3 text-muted">Save the checks and exercise version to Skill Passport. Your worksheet formulas and SQL text stay out of the saved record.</p>
      <Button type="button" variant="soft" aria-describedby="practical-saving-scope" disabled={state === "saving"} onClick={save}>
        {state === "saving" ? "Saving result…" : "Save result"}
      </Button>
      {error && <p role="alert" className="mt-2 text-rust">{error}</p>}
    </>}
  </div>;
}
