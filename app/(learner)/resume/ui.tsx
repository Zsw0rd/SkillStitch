"use client";
import { PERSONAL_GOAL_NAME } from "@/lib/careerCatalog";
import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  FileUp,
  Loader2,
  Check,
  FileText,
  LockKeyhole,
  ScanText,
  ListChecks,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
type Parsed = {
  filename: string;
  name: string;
  email: string;
  phone: string;
  skills: { name: string; evidence: string }[];
  matched_app_skills: { name: string; evidence_skills: string[] }[];
  sections: Record<string, string[]>;
  role_suggestions: { name: string; similarity: number }[];
  text: string;
  pages: number | null;
  page_count_known: boolean;
  methods: string[];
  warnings: string[];
  note: string;
  model: string;
};
export function ResumeUI({
  profile,
  roles,
}: {
  profile: any;
  roles: { id: string; name: string }[];
}) {
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<Parsed | null>(null);
  const [busy, setBusy] = useState(false),
    [saving, setSaving] = useState(false);
  const [error, setError] = useState(""),
    [saved, setSaved] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState(profile?.full_name || "");
  const [role, setRole] = useState("");
  const [keepExisting, setKeepExisting] = useState(true);
  const [existingSkills, setExistingSkills] = useState(
    profile?.current_skills_text || "",
  );
  const busyRequest = useRef(false), savingRequest = useRef(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const errorNotice = useRef<HTMLParagraphElement>(null);
  const savedNotice = useRef<HTMLDivElement>(null);
  const evidenceId = useId();
  const [focusIntent, setFocusIntent] = useState<{ target: "upload" | "review" | "error" | "saved" } | null>(null);
  useEffect(() => {
    if (!focusIntent) return;
    ({upload: uploadInput, review: reviewHeading, error: errorNotice, saved: savedNotice})[focusIntent.target].current?.focus();
  }, [focusIntent]);
  async function upload(file?: File) {
    if (!file || busyRequest.current || savingRequest.current) return;
    setError("");
    setSaved(false);
    if (file.size > 4 * 1024 * 1024 || !/\.(pdf|docx)$/i.test(file.name)) {
      setError("Choose a PDF or DOCX up to 4 MB.");
      setFocusIntent({target: "error"});
      return;
    }
    busyRequest.current = true;
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/resume", {
        method: "POST",
        body: form,
      });
      const parsed = await response.json();
      if (!response.ok) throw new Error(parsed.error);
      setResult(parsed);
      setSelected(parsed.skills.map((s: any) => s.name));
      setName(parsed.name || profile?.full_name || "");
      setFocusIntent({target: "review"});
    } catch (e: any) {
      setError(e.message);
      setFocusIntent({target: "error"});
    } finally {
      busyRequest.current = false;
      setBusy(false);
    }
  }
  async function apply() {
    if (!result || busyRequest.current || savingRequest.current) return;
    savingRequest.current = true;
    setSaving(true);
    setError("");
    try {
      const previous = keepExisting
        ? existingSkills
            .split(/[,;\n]/)
            .map((s: string) => s.trim())
            .filter(Boolean)
        : [];
      const nextSkills = [...new Set([...previous, ...selected])];
      const response = await fetch("/api/resume", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          skills: nextSkills,
          ...(role ? { role_id: role } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setExistingSkills(nextSkills.join(", "));
      setSaved(true);
      setFocusIntent({target: "saved"});
    } catch (e: any) {
      setError(e.message);
      setFocusIntent({target: "error"});
    } finally {
      savingRequest.current = false;
      setSaving(false);
    }
  }
  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header className="page-header !mb-0">
        <div>
          <p className="eyebrow mb-2">Your starting point</p>
          <h1 className="page-title">There’s a story in your resume.</h1>
          <p className="page-description">
            Bring what you’ve already done. Turn your experience into a starting
            point for what comes next.
          </p>
        </div>
      </header>
      <ol className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted" aria-label="Resume steps">
        <li aria-current={!result ? "step" : undefined} className={result ? "text-forest" : "font-semibold text-ink"}>
          1. Upload your resume
        </li>
        <ArrowRight size={12} aria-hidden="true" />
        <li aria-current={result && !saved ? "step" : undefined} className={result && !saved ? "font-semibold text-ink" : saved ? "text-forest" : ""}>
          2. Review what we found
        </li>
        <ArrowRight size={12} aria-hidden="true" />
        <li aria-current={saved ? "step" : undefined} className={saved ? "font-semibold text-forest" : ""}>
          3. Make it yours
        </li>
      </ol>
      <div className="grid items-start gap-10 lg:grid-cols-[1.6fr_1fr]">
        <label
          className={`upload-zone flex flex-col items-center justify-center ${busy ? "opacity-60 cursor-wait" : ""}`}
          data-dragging={dragging}
          onDragOver={(e) => {
            e.preventDefault();
            if (!busy && !saving) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!busy && !saving) void upload(e.dataTransfer.files[0]);
          }}
        >
          <span className="flex h-14 w-14 items-center justify-center rounded-xl border border-line bg-paper text-forest">
            {busy ? (
              <Loader2 className="motion-safe:animate-spin" size={25} aria-hidden="true" />
            ) : (
              <FileUp size={25} strokeWidth={1.5} />
            )}
          </span>
          <span className="block mt-5 text-lg font-semibold">
            {busy
              ? "Finding the story in your resume…"
              : "Drop your resume here"}
          </span>
          <span className="mt-2 text-sm text-muted">
            {busy ? (
              "Hang tight. This may take a moment for scanned pages."
            ) : (
              <>
                or{" "}
                <span className="font-semibold text-forest underline underline-offset-4">
                  browse your files
                </span>
              </>
            )}
          </span>
          <span className="mt-6 block text-[13px] text-muted">
            PDF or DOCX · up to 4 MB · up to 12 PDF pages
          </span>
          <input
            ref={uploadInput}
            aria-label="Upload resume"
            type="file"
            accept=".pdf,.docx"
            disabled={busy || saving}
            className="sr-only"
            onChange={(e) => {
              void upload(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        <aside aria-label="How resume import works">
          <p className="eyebrow">From document to direction</p>
          <div className="divided mt-3">
            {[
              {
                Icon: ScanText,
                title: "Find the useful details",
                text: "We read skills, experience, education, and projects from your document.",
              },
              {
                Icon: ListChecks,
                title: "You stay in control",
                text: "Review the extraction. Choose the skills and name you want to save.",
              },
              {
                Icon: LockKeyhole,
                title: "Keep your story yours",
                text: "Your original file is not retained. Only the profile fields you apply are saved.",
              },
            ].map(({ Icon, title, text }) => (
              <div key={title} className="flex gap-3 py-4">
                <Icon
                  size={18}
                  className="mt-0.5 text-moss"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <div>
                  <h2 className="text-sm font-semibold">{title}</h2>
                  <p className="mt-1 text-[13px] leading-6 text-muted">
                    {text}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </aside>
      </div>
      <p className="max-w-prose text-[13px] leading-6 text-muted">
        A resume shows what you’ve worked with. Assessments help measure what
        you know. Imported skills won’t change your scores or XP.
      </p>
      {busy && (
        <p role="status" className="sr-only">
          Reading your resume. Please wait.
        </p>
      )}
      {error && (
        <p
          ref={errorNotice}
          tabIndex={-1}
          role="alert"
          className="callout"
          data-tone="danger"
        >
          {error}
        </p>
      )}
      {result && (
        <>
          <section className="space-y-6 border-t border-line-strong pt-8" aria-busy={busy || saving || undefined}>
            <div className="flex flex-wrap gap-3 items-center justify-between">
              <div className="flex gap-3 items-center">
                <span className="icon-tile">
                  <FileText size={19} aria-hidden="true" />
                </span>
                <div>
                  <p className="eyebrow mb-1">Review & refine</p>
                  <h2 ref={reviewHeading} tabIndex={-1} className="font-display text-[28px] font-bold leading-tight">Here’s what we found.</h2>
                </div>
              </div>
              <Badge tone="good">{selected.length} skills selected</Badge>
            </div>
            <p className="text-[13px] text-muted">
              {result.filename} · {result.pages === null || result.page_count_known === false
                ? "DOCX document · page count unavailable"
                : `${result.pages} ${result.pages === 1 ? "page" : "pages"}`}
            </p>
            <div className="grid md:grid-cols-2 gap-5">
              <label className="field-label block">
                Your name
                <Input
                  className="mt-2"
                  value={name}
                  disabled={busy || saving}
                  maxLength={120}
                  onChange={(e) => {setName(e.target.value); setSaved(false);}}
                />
              </label>
              <label className="field-label block">
                Target role
                <select
                  className="mt-2 block min-h-11 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm font-normal"
                  value={role}
                  disabled={busy || saving}
                  onChange={(e) => {setRole(e.target.value); setSaved(false);}}
                >
                  <option value="">Keep current target</option>
                  {roles.filter(r => r.name !== PERSONAL_GOAL_NAME).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="border-y border-line py-5">
              <h3 className="section-title">
                Skills to bring into your profile
              </h3>
              <p className="field-hint mt-1">
                Select the skills you want to keep. Expand “Take a closer look
                at the extraction” below to review where each skill was mentioned.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                {result.skills.map((skill, index) => (
                  <label
                    key={skill.name}
                    title={skill.evidence}
                    className={`chip cursor-pointer !min-h-11 ${selected.includes(skill.name) ? "!border-forest !bg-sage-soft !text-forest" : ""}`}
                  >
                    <input
                      className="mr-2 accent-forest"
                      type="checkbox"
                      checked={selected.includes(skill.name)}
                      disabled={busy || saving}
                      aria-describedby={`${evidenceId}-${index}`}
                      onChange={(e) => {
                        setSaved(false);
                        setSelected((s) =>
                          e.target.checked
                            ? [...s, skill.name]
                            : s.filter((n) => n !== skill.name),
                        );
                      }}
                    />
                    {skill.name}
                    <span hidden id={`${evidenceId}-${index}`}>{skill.evidence}</span>
                  </label>
                ))}
              </div>
              {!result.skills.length && (
                <p className="text-muted text-sm mt-4">
                  No supported skill mentions found. You can add your skills in
                  your profile.
                </p>
              )}
              <label className="mt-5 flex min-h-11 items-center text-sm text-muted">
                <input
                  className="mr-2 accent-forest"
                  type="checkbox"
                  checked={keepExisting}
                  disabled={busy || saving}
                  onChange={(e) => {setKeepExisting(e.target.checked); setSaved(false);}}
                />
                Keep skills already in my profile
              </label>
            </div>
            <div className="divided border-b border-line text-sm leading-6 text-muted [&>p]:py-3">
              <p>
                Contact detected:{" "}
                {[result.email, result.phone].filter(Boolean).join(" · ") ||
                  "None"}
                . Shown for your review; contact details won’t be applied.
              </p>
              {result.role_suggestions[0] && (
                <p>
                  Closest career context:{" "}
                  <span className="font-semibold text-ink">
                    {result.role_suggestions[0].name}
                  </span>
                  . This is a suggestion, not a skill assessment.
                </p>
              )}
              {result.matched_app_skills.length > 0 && (
                <p>
                  Related learning areas:{" "}
                  {result.matched_app_skills.map((s) => s.name).join(", ")}.
                </p>
              )}
            </div>
            <Button disabled={busy} loading={saving} onClick={apply}>
              {saving ? (
                "Saving your changes…"
              ) : (
                <>
                  Apply to my profile
                  <ArrowRight size={15} aria-hidden="true" />
                </>
              )}
            </Button>
            {saved && (
              <div
                ref={savedNotice}
                tabIndex={-1}
                role="status"
                className="callout flex-wrap items-center gap-x-3"
                data-tone="success"
              >
                <Check size={17} aria-hidden="true" />
                <span className="font-semibold">
                  Your profile has a new starting point.
                </span>
                <Link
                  href="/daily-test"
                  className="font-semibold underline underline-offset-4"
                >
                  Take a baseline assessment
                </Link>
                <Link href="/roadmap" className="font-semibold underline underline-offset-4">
                  Explore roadmap
                </Link>
              </div>
            )}
          </section>
          <div className="grid gap-x-10 gap-y-8 md:grid-cols-2">
            {Object.entries(result.sections)
              .filter(([key]) =>
                [
                  "education",
                  "experience",
                  "projects",
                  "certifications",
                ].includes(key),
              )
              .map(([key, lines]) => (
                <section key={key}>
                  <h2 className="section-title border-b border-line pb-3 capitalize">{key}</h2>
                  <p className="mt-4 whitespace-pre-wrap text-sm leading-7 text-muted">
                    {lines.join("\n")}
                  </p>
                </section>
              ))}
          </div>
          <details className="rounded-xl border border-line bg-surface px-5 py-2">
            <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold">
              Take a closer look at the extraction
            </summary>
            <pre className="mt-4 text-[13px] leading-7 font-sans whitespace-pre-wrap break-words text-muted">
              {result.text}
            </pre>
            <ul className="mt-4 space-y-2 text-[13px] leading-6">
              {result.skills.map((s) => (
                <li key={s.name}>
                  <strong>{s.name}:</strong> {s.evidence}
                </li>
              ))}
            </ul>
            <div className="mt-6 space-y-2 border-t border-line pt-4 pb-3 text-[13px] text-muted">
              {result.warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
              <p>
                Processing: {result.methods.join(", ")}. Career context:{" "}
                {result.model}.
              </p>
            </div>
          </details>
          <button
            disabled={busy || saving}
            className="min-h-11 text-sm text-muted underline underline-offset-4"
            onClick={() => {
              setResult(null);
              setSelected([]);
              setName(profile?.full_name || "");
              setSaved(false);
              setFocusIntent({target: "upload"});
            }}
          >
            Clear this extraction
          </button>
        </>
      )}
    </div>
  );
}
