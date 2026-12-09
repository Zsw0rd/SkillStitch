"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { analyzeJobPosting, JOB_POSTING_LIMIT, JOB_PREPARATION_TARGET, type JobSkill } from "@/lib/jobGap";
import { readJobPostingDraft, storeJobPostingDraft } from "@/lib/jobPostingDraft";
import { bindAssessmentDraftOwner, browserDraftStorage } from "@/lib/assessmentDrafts";
import { focusedPracticeHref } from "@/lib/focusedPractice";
import { interviewQuestions, type InterviewPractice } from "./interview";

type Match = ReturnType<typeof analyzeJobPosting>["items"][number];

function checkLabel(skill: JobSkill) {
  return skill.score === null ? "Take a baseline check" : skill.score < JOB_PREPARATION_TARGET ? "Practice this skill" : "Recheck this skill";
}

function scoreLabel(skill: JobSkill) {
  return skill.score === null ? "No saved knowledge score" : `${skill.score}% rolling knowledge score`;
}

export function JobGap({ ownerId, skills, resources, interview, openInterview }: {
  ownerId: string;
  skills: JobSkill[];
  resources: Record<string, { title: string; url: string }>;
  interview: InterviewPractice | null;
  openInterview: boolean;
}) {
  const [posting, setPosting] = useState("");
  const [analyzed, setAnalyzed] = useState(false);
  const [keepInTab, setKeepInTab] = useState(false);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const interviewDetails = useRef<HTMLDetailsElement>(null);
  const interviewSummary = useRef<HTMLElement>(null);
  const result = useMemo(() => analyzed ? analyzeJobPosting(posting, skills) : null, [analyzed, posting, skills]);
  const next = result?.items.find(({ skill, priority, alternative }) =>
    priority === "Required" && !alternative && (skill.score === null || skill.score < JOB_PREPARATION_TARGET));
  const rehearsal = interview && interviewQuestions(interview, result?.items ?? []);

  useEffect(() => {
    if (openInterview && interviewDetails.current) interviewDetails.current.open = true;
  }, [openInterview]);

  useEffect(() => {
    const storage = browserDraftStorage();
    if (!storage || !bindAssessmentDraftOwner(storage, ownerId)) { setStorageUnavailable(true); return; }
    const saved = readJobPostingDraft(storage, ownerId);
    if (saved) {
      setPosting(saved.text);
      setAnalyzed(saved.analyzed);
      setKeepInTab(true);
    }
  }, [ownerId]);

  function saveDraft(text: string, ready: boolean, keep: boolean) {
    const storage = browserDraftStorage();
    if (!storage || !storeJobPostingDraft(storage, keep && text.trim() ? { ownerId, text, analyzed: ready } : null)) {
      setStorageUnavailable(true);
    }
  }

  function clear() {
    setPosting("");
    setAnalyzed(false);
    saveDraft("", false, false);
    field.current?.focus();
  }

  function showPlan() {
    if (!posting.trim()) return;
    setAnalyzed(true);
    saveDraft(posting, true, keepInTab);
    requestAnimationFrame(() => heading.current?.focus());
  }

  function showInterview() {
    if (interviewDetails.current) interviewDetails.current.open = true;
    requestAnimationFrame(() => interviewSummary.current?.focus({ preventScroll: true }));
  }

  function preparationStep({ skill, alternative }: Match) {
    if (alternative) return "Confirm which alternative the employer accepts before spending time on this skill.";
    if (skill.score === null) return "Use a short knowledge check to find what to study first.";
    if (skill.score < JOB_PREPARATION_TARGET) return "Review the resource or take a focused check. Revisit the answers you miss.";
    return "Try the task in the posting and keep a work sample you can explain.";
  }

  return <div className="mx-auto max-w-6xl">
    <header className="page-header">
      <div>
        <h1 className="page-title">Job preparation</h1>
        <p className="page-description">Compare a job posting with your skills, then use the matches to prepare for an interview.</p>
      </div>
    </header>
    <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start">
    <form className="lg:sticky lg:top-24" onSubmit={event => { event.preventDefault(); showPlan(); }}>
      <label htmlFor="job-posting" className="section-title block">Job description</label>
      <p id="job-posting-help" className="field-hint mb-3 mt-1">Paste the responsibilities and qualifications with their headings. Analysis runs in this browser.</p>
      <textarea ref={field} id="job-posting" aria-describedby="job-posting-help" value={posting} required rows={analyzed ? 5 : 9}
        onChange={event => {
          setPosting(event.target.value);
          setAnalyzed(false);
          if (keepInTab) saveDraft(event.target.value, false, true);
        }} maxLength={JOB_POSTING_LIMIT}
        className="block w-full resize-y rounded-xl border border-line-strong bg-surface p-3.5 text-sm leading-relaxed focus-visible:outline focus-visible:outline-2 focus-visible:outline-forest"
        placeholder={"Required qualifications\n• Use SQL to analyze customer data\n\nPreferred qualifications\n• Familiarity with Tableau"} />
      <label className="mt-3 flex min-h-11 items-center gap-2.5 text-[13px]">
        <input type="checkbox" className="h-4 w-4 accent-forest" checked={keepInTab} disabled={storageUnavailable} onChange={event => {
          setKeepInTab(event.target.checked);
          saveDraft(posting, analyzed, event.target.checked);
        }} />
        Keep this posting in this tab while I practice
      </label>
      {storageUnavailable && <p className="field-hint mt-2">This browser could not save the posting for your return.</p>}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!posting.trim()}>Analyze job description</Button>
        {posting && <Button type="button" variant="soft" onClick={clear}>Clear text</Button>}
        <span className="text-[13px] text-muted">{posting.length.toLocaleString()} / {JOB_POSTING_LIMIT.toLocaleString()} characters</span>
      </div>
    </form>
    <div className="min-w-0">
    {!result && <div className="empty-state !max-w-sm rounded-2xl border border-dashed border-line-strong bg-paper-soft/60"><h2>Your plan appears here</h2><p>Paste a job description and analyze it. You will see matched skills, gaps and a preparation order.</p></div>}
    {result && <section className="space-y-5" aria-labelledby="job-plan">
      <div>
        <h2 id="job-plan" ref={heading} tabIndex={-1} className="font-display text-[28px] font-bold leading-tight">Targeted preparation plan</h2>
        <p className="mt-2 text-sm text-muted">{result.items.length} matched {result.items.length === 1 ? "skill" : "skills"} · {result.manual.length} {result.manual.length === 1 ? "line needs" : "lines need"} a direct check</p>
        {rehearsal?.postingSkill && <a href="#interview" className="section-link mt-3" onClick={showInterview}>Rehearse an answer about {rehearsal.postingSkill}</a>}
      </div>
      {next && <section className="rounded-2xl bg-sage-soft p-5">
        <h3 className="text-lg font-semibold">Start with {next.skill.name}</h3>
        <p className="mt-1 text-sm text-muted">{scoreLabel(next.skill)}. The posting lists this skill as required.</p>
        <Link href={focusedPracticeHref(next.skill.id)} className="primary-link mt-3">{checkLabel(next.skill)}</Link>
      </section>}
      {result.items.length ? <>
        <p className="text-sm text-muted">The {JOB_PREPARATION_TARGET}% practice reference helps order your study. Check the quoted wording for the employer’s exact expectations.</p>
        <ol className="divided border-y border-line">
          {result.items.map(item => {
            const { skill, priority, alternative, quotes } = item;
            const resource = resources[skill.key];
            return <li key={skill.key} className="break-words py-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-semibold">{skill.name}</h3>
                <p className="text-[13px] font-semibold text-forest">{priority}{alternative ? " · possible alternative" : ""}</p>
              </div>
              <p className="mt-1.5 text-[13px] text-muted">{scoreLabel(skill)}
                {skill.assessedAt && <> · Updated <time dateTime={skill.assessedAt}>{skill.assessedAt.slice(0, 10)}</time></>}</p>
              <ul className="mt-3 space-y-2 border-l-2 border-sage pl-3 text-sm text-muted">{quotes.map(quote => <li key={quote}>{quote}</li>)}</ul>
              <p className="mt-3 text-sm">{preparationStep(item)}</p>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
                {skill.id !== next?.skill.id && <Link className="section-link" href={focusedPracticeHref(skill.id)}>{checkLabel(skill)}</Link>}
                {skill.onRoadmap && <Link className="section-link" href={`/roadmap?skill=${encodeURIComponent(skill.id)}#learning-map`}>Open in your roadmap</Link>}
                {skill.key === "sql" && <Link href="/practical/sql" className="section-link">Try the SQL sandbox</Link>}
                {skill.key === "spreadsheets" && <Link href="/practical/spreadsheet" className="section-link">Try spreadsheet practice</Link>}
                {resource && <a className="section-link" href={resource.url} target="_blank" rel="noopener noreferrer">{resource.title} <span className="sr-only">(opens in a new tab)</span></a>}
              </div>
            </li>;
          })}
        </ol>
      </> : <p className="callout" data-tone="info">Add the responsibilities and qualifications to find supported matches.</p>}
      {result.manual.length > 0 && <section className="break-words rounded-2xl bg-paper-soft p-5">
        <h3 className="font-semibold">Requirements to check directly</h3>
        <ul className="mt-3 space-y-3">
          {result.manual.map(item => <li key={item.text}>
            <p className="text-[13px] font-semibold text-muted">{item.priority} · {item.reason}</p>
            <p className="mt-1 text-sm">{item.text}</p>
          </li>)}
        </ul>
      </section>}
      <Link href="/skill-passport" className="section-link">Review your Skill Passport evidence</Link>
    </section>}
    </div>
    </div>
    <details id="interview" ref={interviewDetails} open={openInterview} className="panel mt-10 scroll-mt-28 p-5 sm:p-6">
      <summary ref={interviewSummary} className="section-title min-h-11 cursor-pointer py-2">Interview practice</summary>
      {interview && rehearsal ? (
        <div className="mt-4 space-y-4">
          <p className="text-sm text-muted">
            {rehearsal.postingSkill
              ? `Your evidence question now uses ${rehearsal.postingSkill} from the posting.`
              : `${interview.roleName} · Rehearse an answer, then open the rubric to review it.`}
          </p>
          {!interview.hasCareer && !rehearsal.postingSkill && (
            <Link href="/careers" className="section-link">Choose a career for tailored scenarios</Link>
          )}
          {rehearsal.questions.map(question => (
            <section key={question.title} className="border-t border-line pt-4">
              <h2 className="font-semibold">{question.title}</h2>
              <p className="mt-2 text-sm leading-6 text-muted">{question.prompt}</p>
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-semibold">Show answer rubric</summary>
                <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-muted">
                  {question.checks.map(check => <li key={check}>{check}</li>)}
                </ul>
              </details>
            </section>
          ))}
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-muted">Rehearse interview scenarios and review your answers with StitchUp.</p>
          <Link href="/pricing" className="section-link">Explore StitchUp</Link>
        </div>
      )}
    </details>
  </div>;
}
