"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { QuestionOptions } from "@/components/QuestionOptions";
import { ConfidenceBadge, type ConfidenceLevel } from "@/components/learning/ConfidenceBadge";
import { PracticeFeedback, type PracticeQuestion } from "../../practice-test/feedback";

type PublicQuestion = { id: string; prompt: string; options: string[]; skill_id: string; skill_name: string; difficulty: number; source_url: string };
type Pending = { done: false; status: "pending_commit"; session_id: string };
type Live = { done: false; status?: undefined; session_id: string; step: number; question: PublicQuestion; progress: { answered: number; max: number }; difficultyLabel: string };
type Review = { id: string; selected_index: number; correct_index: number; explanation: string; is_correct: boolean; selected_feedback?: string };
type Final = {
  done: true; session_id: string; score: number; correct: number; total: number; questions: PublicQuestion[]; review: Review[];
  ability: { label: string; confidence: ConfidenceLevel; knowledgeScore: number | null; scoreRange: [number, number] | null };
  stop_reason: "precision_reached" | "max_items" | "pool_exhausted" | null; limited_coverage: boolean; fallbacks: string[];
};

const STOP_COPY: Record<string, string> = {
  precision_reached: "The check stopped once the estimate was precise enough.",
  max_items: "The check reached its 20-question limit.",
  pool_exhausted: "The check used every unseen question available for this skill.",
};

async function readJson(response: Response) {
  return response.json().catch(() => ({})) as Promise<Record<string, any>>;
}

export function SkillCheckClient({ skillId, skillName, reportsEnabled = false }: { skillId: string; skillName: string; reportsEnabled?: boolean }) {
  const storageKey = `skill-check:${skillId}`;
  const [live, setLive] = useState<Live | null>(null);
  const [final, setFinal] = useState<Final | null>(null);
  const [selected, setSelected] = useState<number | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const heading = useRef<HTMLDivElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);

  const apply = useCallback((data: Live | Final) => {
    setSelected(undefined);
    if (data.done) {
      setFinal(data); setLive(null); setError(null);
      try { sessionStorage.removeItem(storageKey); } catch {}
    } else {
      setLive(data); setFinal(null);
      try { sessionStorage.setItem(storageKey, data.session_id); } catch {}
    }
  }, [storageKey]);

  /** Restore is read-only; a finished-but-uncommitted check is committed by this POST (idempotent). */
  const finalize = useCallback(async (sessionId: string) => {
    const response = await fetch("/api/assessments/adaptive/answer", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session_id: sessionId, finalize: true }),
    });
    const data = await readJson(response);
    if (response.ok && data.done) { apply(data as Final); return; }
    setError(data.error || "Your answers are saved, but the result is not confirmed yet. Try again shortly.");
  }, [apply]);

  const restore = useCallback(async (sessionId: string, quiet = false) => {
    setLoading(true);
    try {
      const response = await fetch(`/api/assessments/adaptive/restore?session_id=${encodeURIComponent(sessionId)}`, { cache: "no-store" });
      const data = await readJson(response);
      if (response.ok && (data as Pending).status === "pending_commit") { await finalize(sessionId); return; }
      if (response.ok) { apply(data as Live | Final); return; }
      try { sessionStorage.removeItem(storageKey); } catch {}
      setLive(null);
      if (!quiet) setError(data.error || "This skill check could not be restored. Start a new one.");
    } catch {
      if (!quiet) setError("This skill check could not be restored. Check your connection and try again.");
    } finally { setLoading(false); }
  }, [apply, finalize, storageKey]);

  useEffect(() => {
    let saved: string | null = null;
    try { saved = sessionStorage.getItem(storageKey); } catch {}
    if (saved) void restore(saved, true);
  }, [restore, storageKey]);

  useEffect(() => { if (live) heading.current?.focus(); }, [live?.question.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (final) resultHeading.current?.focus(); }, [final]);

  async function start() {
    setLoading(true); setError(null); setNotice(null);
    try {
      const response = await fetch("/api/assessments/adaptive/start", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ skill_id: skillId }),
      });
      const data = await readJson(response);
      if (!response.ok) { setError(data.error || "The skill check could not start. Try again shortly."); return; }
      apply(data as Live);
    } catch {
      setError("The skill check could not start. Check your connection and try again.");
    } finally { setLoading(false); }
  }

  async function submit() {
    if (!live || selected === undefined) return;
    setLoading(true); setError(null); setNotice(null);
    try {
      const response = await fetch("/api/assessments/adaptive/answer", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: live.session_id, step: live.step, question_id: live.question.id, selected_index: selected }),
      });
      const data = await readJson(response);
      if (response.status === 409) {
        setNotice("This question was already answered, perhaps in another tab. You are back at the current question.");
        setLoading(false);
        await restore(live.session_id);
        return;
      }
      if (!response.ok) {
        if (response.status === 410 || response.status === 404) { try { sessionStorage.removeItem(storageKey); } catch {} setLive(null); }
        setError(data.error || "Your answer was not saved. Try again.");
        // A 503 after the last answer leaves the commit pending; restore then finalizes it (POST).
        if (response.status === 503) { setLoading(false); await restore(live.session_id, true); }
        return;
      }
      apply(data as Live | Final);
    } catch {
      setError("Your answer was not confirmed. Submit it again; it will not be counted twice.");
    } finally { setLoading(false); }
  }

  const reviewQuestions: PracticeQuestion[] = final
    ? final.questions.map(q => {
      const r = final.review.find(item => item.id === q.id);
      return { ...q, ...(r ? { correct_index: r.correct_index, selected_index: r.selected_index, explanation: r.explanation, selected_feedback: r.selected_feedback } : {}) };
    })
    : [];
  const percent = live ? Math.round(live.progress.answered / live.progress.max * 100) : 0;

  return (
    <div>
      <header className="page-header">
        <div>
          <p className="eyebrow">Skill check</p>
          <h1 className="page-title">{skillName}</h1>
          <p className="page-description">One question at a time. The next question adapts to your answers; results and explanations appear at the end.</p>
        </div>
      </header>

      {error && <div role="alert" className="callout mb-6 !block" data-tone="danger"><p>{error}</p></div>}
      {notice && <div role="status" className="callout mb-6 !block"><p>{notice}</p></div>}

      {!live && !final && (
        loading ? (
          <div className="panel p-8" role="status">
            <Loader2 className="mx-auto h-6 w-6 text-forest motion-safe:animate-spin" aria-hidden="true" />
            <p className="mt-4 text-center text-sm text-muted">Preparing your skill check...</p>
          </div>
        ) : (
          <section className="panel p-6 sm:p-8" aria-labelledby="skill-check-start">
            <h2 id="skill-check-start" className="text-lg font-semibold">Up to 20 questions</h2>
            <p className="mt-2 max-w-prose text-[15px] leading-7 text-muted">
              Questions get easier or harder based on your answers. The check ends when the estimate is precise enough or after 20 questions. You will not see whether each answer was correct until the end.
            </p>
            <Button size="lg" className="mt-6" onClick={start}><Sparkles className="h-4 w-4" />Start skill check</Button>
          </section>
        )
      )}

      {live && (
        <div className="mx-auto max-w-3xl">
          <div className="mb-8">
            <div className="flex items-center justify-between gap-3 text-sm">
              <p className="font-semibold text-ink">Question {live.progress.answered + 1} <span className="font-normal text-muted">(up to {live.progress.max})</span></p>
              <Badge tone="neutral">{live.difficultyLabel}</Badge>
            </div>
            <div role="progressbar" aria-label="Skill check progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="mt-3 h-1 w-full overflow-hidden rounded-full bg-line">
              <div className="h-full rounded-full bg-forest" style={{ width: `${percent}%` }} />
            </div>
          </div>
          <div ref={heading} role="heading" aria-level={2} tabIndex={-1} className="mb-6 max-w-[65ch] whitespace-pre-wrap text-[19px] font-semibold leading-8 text-ink outline-none sm:text-[20px]">{live.question.prompt}</div>
          <QuestionOptions question={live.question.prompt} options={live.question.options} value={selected} onChange={setSelected} disabled={loading} />
          <div className="mt-8 flex justify-end border-t border-line pt-5">
            <Button size="lg" disabled={loading || selected === undefined} loading={loading} onClick={submit}>
              {loading ? "Saving answer..." : "Submit answer"}<ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      {final && (
        <div className="mx-auto max-w-3xl space-y-8">
          <section className="border-b border-line pb-8" aria-labelledby="skill-check-result">
            <h2 id="skill-check-result" ref={resultHeading} tabIndex={-1} className="text-lg font-semibold outline-none">Your result: {final.ability.label.toLowerCase()}</h2>
            <div className="mt-4 rounded-xl border border-line bg-surface p-5">
              <ConfidenceBadge confidence={final.ability.confidence} />
              {final.ability.knowledgeScore !== null ? <>
                <p className="mt-3 font-display text-[56px] font-bold leading-none text-ink">{final.ability.knowledgeScore}</p>
                <p className="mt-2 text-sm leading-6">Estimated knowledge score{final.ability.scoreRange && <>, likely between {final.ability.scoreRange[0]} and {final.ability.scoreRange[1]}</>}.</p>
              </> : <p className="mt-3 text-[17px] font-medium leading-7">Not enough evidence yet for a precise score{final.ability.scoreRange && <> (likely between {final.ability.scoreRange[0]} and {final.ability.scoreRange[1]})</>}.</p>}
              <p className="mt-3 text-xs leading-5 text-muted">This estimate uses only this check and does not change your saved skill score. Question difficulty is authored, not statistically calibrated.</p>
            </div>
            <p className="mt-4 text-sm text-muted">You answered {final.correct} of {final.total} questions correctly. Questions adapted to your answers, so this count is not a skill score.</p>
            {final.stop_reason && <p className="mt-4 text-sm text-muted">{STOP_COPY[final.stop_reason]}</p>}
            {final.limited_coverage && <p className="mt-1 text-sm text-muted">Some parts of this skill had no unseen questions, so coverage was limited.</p>}
          </section>
          <PracticeFeedback questions={reviewQuestions} answers={{}} focused reportsEnabled={reportsEnabled} />
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => { setFinal(null); void start(); }}>Take another check</Button>
            <Link href="/skill-passport" prefetch={false} className="secondary-link">Open Skill Passport</Link>
          </div>
        </div>
      )}
    </div>
  );
}
