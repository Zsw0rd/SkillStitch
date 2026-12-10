"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/toast/bus";
import { Badge } from "@/components/ui/badge";
import {
  ArrowLeft,
  Dumbbell,
  TrendingUp,
  Sparkles,
  Loader2,
  ArrowRight,
} from "lucide-react";
import Link from "next/link";

import { QuestionOptions } from "@/components/QuestionOptions";
import { useAssessmentDraft } from "@/components/useAssessmentDraft";
import { AssessmentDraftNotice } from "@/components/AssessmentDraftNotice";
import { useQuestionNavigation } from "@/components/useQuestionNavigation";

import { PracticeFeedback, type PracticeQuestion } from "./feedback";

interface Props {
  reportsEnabled?: boolean;
  ownerId: string;
  contextKey: string;
  recentAttempts: {
    score: number;
    difficulty_level: number;
    created_at: string;
  }[];
  skillNames: string[];
  focus: { id: string; name: string } | null;
}

const DIFF_LABELS = ["", "Easy", "Moderate", "Intermediate", "Hard", "Expert"];
const DIFF_TONES: Record<number, string> = {
  1: "good",
  2: "good",
  3: "warn",
  4: "bad",
  5: "bad",
};

export function PracticeTestClient({ ownerId, contextKey, recentAttempts, skillNames, focus, reportsEnabled = false }: Props) {
  const [stage, setStage] = useState<"start" | "quiz" | "done">(
    "start",
  );
  const [loading, setLoading] = useState(false);
  const [questions, setQuestions] = useState<PracticeQuestion[]>([]);
  const [assessmentToken, setAssessmentToken] = useState("");
  const [sessionId, setSessionId] = useState<string | undefined>();
  const [index, setIndex] = useState(0);
  const { questionHeading, moveQuestion } = useQuestionNavigation(index, setIndex);
  const startHeading = useRef<HTMLHeadingElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (stage === "done") resultHeading.current?.focus(); }, [stage]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<any>(null);
  const [submissionError, setSubmissionError] = useState<{message: string; restart: boolean} | null>(null);
  const [difficulty, setDifficulty] = useState(() =>
    computeAdaptiveDifficulty(recentAttempts),
  );
  const draft = useAssessmentDraft({ ownerId, contextKey, slot: focus ? "focused-practice" : "practice", focusSkillId: focus?.id, onRestore: (session, saved) => {
    setQuestions(session.questions); setAssessmentToken(saved.token); setSessionId(session.session_id); setAnswers(saved.answers);
    setIndex(saved.index); setDifficulty(session.difficulty); setStage("quiz"); setSubmissionError(null);
  } });
  const { persist: persistDraft, expiresAt } = draft;
  useEffect(() => {
    if (stage === "quiz" && assessmentToken && expiresAt) persistDraft({ purpose: "practice", token: assessmentToken, expiresAt, index, answers });
  }, [stage, assessmentToken, expiresAt, index, answers, persistDraft]);

  const total = questions.length || 10;
  const progress =
    stage === "quiz"
      ? (index / total) * 100
      : stage === "done"
        ? 100
        : 0;

  async function startTest() {
    if (!draft.ready || loading) return;
    resetTest();
    setLoading(true);

    try {
      const res = await fetch("/api/roadmap/assess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose: "practice",
          ...(focus ? { focus_skill_id: focus.id } : {}),
        }),
      });

      if (!res.ok) {
        const errData = await res
          .json()
          .catch(() => ({ error: "Unknown error" }));
        toast("Failed to generate questions", errData.error || "Try again.");
        setLoading(false);
        return;
      }

      const data = await res.json();
      const qs = data.questions || [];

      if (qs.length === 0) {
        toast("No questions generated", "Please try again.");
        setLoading(false);
        return;
      }

      setQuestions(qs);
      setAssessmentToken(data.assessment_token);
      setSessionId(data.session_id);
      draft.setExpiresAt(data.expires_at);
      setDifficulty(data.difficulty || 1);
      setStage("quiz");
    } catch (err: any) {
      toast("Network error", err.message);
    }
    setLoading(false);
  }

  async function submitTest() {
    setSubmissionError(null);
    setLoading(true);
    try {
      const answerPayload = questions.map((q) => ({
        question_id: q.id,
        selected_index: answers[q.id] ?? -1,
      }));

      const res = await fetch("/api/practice-test/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answers: answerPayload,
          assessment_token: assessmentToken,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        const message = data.error || "Your result could not be confirmed. Please retry saving.";
        setSubmissionError({ message, restart: res.status === 400 && /assessment.*(?:invalid|expired)/i.test(message) });
        setLoading(false);
        return;
      }

      setResult(data);
      draft.discard();
      setQuestions((current) =>
        current.map((q) => ({
          ...q,
          ...data.review?.find((r: any) => r.id === q.id),
        })),
      );
      setStage("done");

      // Adjust difficulty for next test
      const scorePct = data.score || 0;
      if (!focus && scorePct >= 80 && difficulty < 5) {
        setDifficulty((d) => Math.min(5, d + 1));
      } else if (!focus && scorePct < 40 && difficulty > 1) {
        setDifficulty((d) => Math.max(1, d - 1));
      }

      if (data.newSkillsAdded?.length > 0) {
        toast(
          "New skills unlocked!",
          `Added: ${data.newSkillsAdded.join(", ")}`,
        );
      }
    } catch (err: any) {
      setSubmissionError({ message: err.message || "Your result could not be confirmed. Please retry saving.", restart: false });
    }
    setLoading(false);
  }

  function resetTest() {
    draft.discard();
    setStage("start");
    setQuestions([]);
    setAssessmentToken("");
    setSessionId(undefined);
    setAnswers({});
    setResult(null);
    setIndex(0);
    setSubmissionError(null);
  }

  function discardSession() {
    resetTest();
    requestAnimationFrame(() => startHeading.current?.focus());
  }

  const q = questions[index];
  const diffTone = DIFF_TONES[difficulty] || "neutral";

  // Stats from recent attempts
  const avgScore =
    recentAttempts.length > 0
      ? Math.round(
          recentAttempts.reduce((s, a) => s + a.score, 0) /
            recentAttempts.length,
        )
      : null;

  return (
    <div>
      <header className="page-header">
        <div>
          <p className="eyebrow">Practice lab</p>
          <h1 ref={startHeading} tabIndex={-1} className="page-title">{focus ? `Practice ${focus.name}` : "The practice lab."}</h1>
          <p className="page-description">
            {focus ? "A short knowledge check on one skill." : "Practice across your roadmap skills and use the feedback to choose what to study next."}
          </p>
        </div>
      </header>

      {(stage === "start" || stage === "quiz") && <AssessmentDraftNotice message={draft.message} storageAvailable={draft.storageAvailable} retry={draft.retry} expired={draft.expired} onRetry={draft.retryRestore} onDiscard={discardSession} />}

      {/* Start screen: a calm configuration panel */}
      {stage === "start" && !loading && (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <section className="panel p-6 sm:p-8" aria-labelledby="practice-config">
            <h2 id="practice-config" className="text-lg font-semibold">
              {focus ? "Six questions and a review" : "Practice your roadmap skills"}
            </h2>
            <p className="mt-2 max-w-prose text-[15px] leading-7 text-muted">
              {focus ? "Difficulty uses your saved score for this skill. Review your answers after submitting, then try again or practice the task." : "Each session adapts to your recent results and updates your skill profile."}
            </p>

            <dl className="divided mt-6 border-y border-line text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2 py-3">
                <dt className="text-muted">{focus ? "Skill" : "Skills covered"}</dt>
                <dd className="max-w-[28rem] text-right font-medium">{focus ? focus.name : skillNames.length > 0 ? skillNames.join(", ") : "None available yet"}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-2 py-3">
                <dt className="text-muted">Difficulty</dt>
                <dd className="flex items-center gap-2 font-medium">
                  {!focus && <Badge tone="neutral">Adaptive</Badge>}
                  <Badge tone={diffTone as any}>{DIFF_LABELS[difficulty]}</Badge>
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2 py-3">
                <dt className="text-muted">Feedback</dt>
                <dd className="font-medium">Explanations after you finish</dd>
              </div>
            </dl>

            <div className="mt-6 flex flex-wrap items-center gap-4">
              <Button size="lg" disabled={!skillNames.length || !draft.ready} onClick={startTest}>
                <Sparkles className="h-4 w-4" />
                {focus ? "Start focused practice" : "Start a practice session"}
              </Button>
              {focus && <Link href="/careers/job-gap" prefetch={false} className="section-link min-h-[44px]">Back to job preparation</Link>}
            </div>
          </section>

          {!focus && (
            <section aria-labelledby="practice-recent">
              <h2 id="practice-recent" className="text-lg font-semibold">Recent sessions</h2>
              {recentAttempts.length === 0 ? (
                <p className="mt-3 text-sm leading-6 text-muted">No sessions yet. Your first result will appear here.</p>
              ) : (
                <>
                  <p className="mt-1 text-sm text-muted">
                    {recentAttempts.length} recent {recentAttempts.length === 1 ? "session" : "sessions"} · average {avgScore}%
                  </p>
                  <div className="mt-3 overflow-x-auto rounded-xl border border-line bg-surface">
                    <table className="data-table">
                      <caption className="sr-only">Recent practice sessions</caption>
                      <thead>
                        <tr>
                          <th scope="col">Date</th>
                          <th scope="col">Difficulty</th>
                          <th scope="col" className="text-right">Score</th>
                        </tr>
                      </thead>
                      <tbody>
                        {recentAttempts.map((attempt, i) => (
                          <tr key={i}>
                            <td>{new Date(attempt.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })}</td>
                            <td>{DIFF_LABELS[attempt.difficulty_level] || "Easy"}</td>
                            <td className="text-right font-semibold tabular-nums">{attempt.score}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          )}
        </div>
      )}

      {/* Loading */}
      {loading && stage === "start" && (
        <div className="panel p-8" role="status">
          <Loader2 className="mx-auto h-6 w-6 text-forest motion-safe:animate-spin" aria-hidden="true" />
          <p className="mt-4 text-center text-sm text-muted">Preparing questions...</p>
        </div>
      )}

      {/* Quiz */}
      {stage === "quiz" && q && (
        <div className="mx-auto max-w-3xl">
          <div className="mb-8">
            <div className="flex items-center justify-between gap-3 text-sm">
              <p className="font-semibold text-ink">Question {index + 1} of {questions.length}</p>
              <Badge tone={diffTone as any}>{DIFF_LABELS[difficulty]}</Badge>
            </div>
            <div
              role="progressbar"
              aria-label="Session progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress)}
              className="mt-3 h-1 w-full overflow-hidden rounded-full bg-line"
            >
              <div className="h-full rounded-full bg-forest" style={{ width: `${progress}%` }} />
            </div>
          </div>

          <div ref={questionHeading} role="heading" aria-level={2} tabIndex={-1} className="mb-6 max-w-[65ch] whitespace-pre-wrap text-[19px] font-semibold leading-8 text-ink outline-none sm:text-[20px]" aria-live="polite" aria-atomic="true">{q.prompt}</div>
          <QuestionOptions
            question={q.prompt}
            options={q.options || []}
            value={answers[q.id]}
            onChange={(i) => setAnswers((a) => ({ ...a, [q.id]: i }))}
            disabled={loading || draft.expired}
          />

          {submissionError && <div role="alert" className="callout mt-6 !block" data-tone="danger"><p className="font-semibold">Your result has not been confirmed</p><p className="mt-2">{submissionError.message}</p>{submissionError.restart ? <Button variant="soft" className="mt-3" onClick={startTest} loading={loading}>Start a new session</Button> : <p className="mt-2">Your answers remain in this tab. Use Finish session to retry the same submission safely.</p>}</div>}

          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                disabled={index === 0 || loading}
                onClick={() => moveQuestion(Math.max(0, index - 1))}
              >
                <ArrowLeft size={14} />
                Previous
              </Button>
              <Button variant="ghost" disabled={loading} onClick={discardSession}>
                Discard session
              </Button>
            </div>
            <Button
              size="lg"
              disabled={loading || draft.expired || answers[q.id] === undefined}
              loading={loading}
              onClick={() => {
                if (answers[q.id] === undefined)
                  return toast("Pick an answer");
                if (index + 1 < questions.length) moveQuestion(index + 1);
                else submitTest();
              }}
            >
              {loading
                ? "Saving answers…"
                : index + 1 < questions.length
                  ? "Next question"
                  : "Finish session"}
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Results */}
      {stage === "done" && result && (
        <div className="mx-auto max-w-3xl space-y-8">
          <section className="border-b border-line pb-8" aria-labelledby="practice-results">
            <h2 id="practice-results" ref={resultHeading} tabIndex={-1} className="text-lg font-semibold outline-none">Practice results</h2>
            <p className="mt-3 font-display font-bold text-[72px] leading-none text-ink">{result.score}%</p>
            <p className="mt-3 text-[17px] font-medium">
              {result.correct_count}/{result.total_count} correct
            </p>
            <p className="mt-1 text-sm text-muted">+{result.xp_earned} XP • Level {result.level}</p>
            {result.newSkillsAdded?.length > 0 && (
              <p className="mt-3 flex items-center gap-2 text-sm font-medium text-forest">
                <TrendingUp className="h-4 w-4" aria-hidden="true" />
                New skills unlocked: {result.newSkillsAdded.join(", ")}
              </p>
            )}
            <Badge
              tone={
                result.score >= 80
                  ? "good"
                  : result.score >= 60
                    ? "warn"
                    : "bad"
              }
              className="mt-4"
            >
              {result.correct_count === result.total_count ? "All answers correct" : "Review your missed answers"}
            </Badge>
          </section>

          <PracticeFeedback questions={questions} answers={answers} focused={Boolean(focus)} reportsEnabled={reportsEnabled} sessionId={sessionId} />

          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={startTest}>
              <Dumbbell className="h-4 w-4" />
              Retry practice
            </Button>
            {focus && <Link href="/careers/job-gap" prefetch={false} className="secondary-link">Return to job preparation</Link>}
            {focus?.name === "SQL Fundamentals" && <Link href="/practical/sql" className="secondary-link">Apply it in the SQL sandbox</Link>}
            {focus?.name === "Spreadsheet Analysis" && <Link href="/practical/spreadsheet" className="secondary-link">Apply it in spreadsheet practice</Link>}
            <Link
              href="/skill-passport"
              prefetch={false}
              className="secondary-link"
            >
              <TrendingUp className="h-4 w-4" />
              Open Skill Passport
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

function computeAdaptiveDifficulty(
  attempts: { score: number; difficulty_level: number }[],
): number {
  if (attempts.length === 0) return 1;
  const avg = attempts.reduce((s, a) => s + a.score, 0) / attempts.length;
  const lastDiff = attempts[0]?.difficulty_level || 1;
  if (avg >= 80) return Math.min(5, lastDiff + 1);
  if (avg < 40) return Math.max(1, lastDiff - 1);
  return lastDiff;
}
