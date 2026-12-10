"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/toast/bus";
import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Target,
  Clock3,
  BookOpen,
  ChevronRight,
  CheckCircle,
  XCircle,
} from "lucide-react";

import { QuestionOptions } from "@/components/QuestionOptions";
import { useAssessmentDraft } from "@/components/useAssessmentDraft";
import { AssessmentDraftNotice } from "@/components/AssessmentDraftNotice";
import { useQuestionNavigation } from "@/components/useQuestionNavigation";
import { ReportQuestionButton } from "@/components/learning/ReportQuestionButton";

type Question = {
  id: string;
  prompt: string;
  options: string[];
  correct_index?: number;
  difficulty: number;
  skill_name: string;
  explanation?: string;
};

export function DailyTestClient({ ownerId, contextKey, existingAttempt, coverage, reportsEnabled = false }: { ownerId: string; contextKey: string; existingAttempt: any; coverage: {covered: number; total: number}; reportsEnabled?: boolean }) {
  const [loading, setLoading] = useState(false);
  const [stage, setStage] = useState<"start" | "quiz" | "review" | "done">(
    "start",
  );
  const [questions, setQuestions] = useState<Question[]>([]);
  const [assessmentToken, setAssessmentToken] = useState("");
  const [sessionId, setSessionId] = useState<string | undefined>();
  const [index, setIndex] = useState(0);
  const { questionHeading, moveQuestion } = useQuestionNavigation(index, setIndex);
  const startHeading = useRef<HTMLHeadingElement>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<any>(null);
  const [submissionError, setSubmissionError] = useState<{message: string; restart: boolean} | null>(null);
  const [difficulty, setDifficulty] = useState(1);
  const [difficultyLabel, setDifficultyLabel] = useState("Easy");
  const draft = useAssessmentDraft({ ownerId, contextKey, slot: "daily", disabled: !!existingAttempt?.completed_at,
    onRestore: (session, saved) => {
      setQuestions(session.questions); setAssessmentToken(saved.token); setSessionId(session.session_id); setAnswers(saved.answers);
      setIndex(saved.index); setDifficulty(session.difficulty);
      setDifficultyLabel(["", "Easy", "Moderate", "Intermediate", "Hard", "Expert"][session.difficulty] || "Easy");
      setStage("quiz"); setSubmissionError(null);
    },
  });
  const { persist: persistDraft, expiresAt } = draft;
  useEffect(() => {
    if (stage === "quiz" && assessmentToken && expiresAt) persistDraft({ purpose: "daily", token: assessmentToken, expiresAt, index, answers });
  }, [stage, assessmentToken, expiresAt, index, answers, persistDraft]);

  function discardDraft() {
    draft.discard(); setStage("start"); setQuestions([]); setAssessmentToken(""); setSessionId(undefined); setAnswers({});
    setIndex(0); setResult(null); setSubmissionError(null);
  }

  function discardAssessment() {
    discardDraft();
    requestAnimationFrame(() => startHeading.current?.focus());
  }

  const total = questions.length || 10;
  const progress =
    stage === "quiz"
      ? (index / total) * 100
      : stage === "done" || stage === "review"
        ? 100
        : 0;

  const diffBadgeTone =
    difficulty <= 2 ? "good" : difficulty <= 3 ? "warn" : "bad";
  const completedAttempt = result?.alreadyCompleted ? result : existingAttempt;

  // Check if already completed
  if ((completedAttempt?.completed_at && stage === "start") || result?.alreadyCompleted) {
    return (
      <div className="mx-auto max-w-2xl py-6">
        <CheckCircle className="h-10 w-10 text-forest" aria-hidden="true" />
        <h1 className="page-title mt-5">You showed up. That counts.</h1>
        <p className="mt-4 text-[17px] leading-7 text-ink">
          Today’s saved assessment: {completedAttempt.correct_count}/
          {completedAttempt.total_count} • XP earned:{" "}
          {completedAttempt.xp_earned}
        </p>
        {result?.alreadyCompleted && <p className="callout mt-5" data-tone="info" role="status">Today’s assessment was already saved in another tab or session. This submission did not award additional XP or change your scores.</p>}
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Link href="/roadmap" className="primary-link">View roadmap</Link>
          <Link href="/dashboard" className="secondary-link">Dashboard</Link>
        </div>
      </div>
    );
  }

  async function start() {
    if (!draft.ready || loading) return;
    discardDraft();
    setLoading(true);
    try {
      const res = await fetch("/api/ai/generate-questions", { method: "POST" });
      const data = await res.json();
      if (!res.ok)
        return toast(
          "Could not load questions",
          data.error || "Please try again.",
        );
      if (!data.questions?.length || !data.assessment_token)
        return toast("No questions available", "Please try again.");
      setSubmissionError(null);
      setQuestions(data.questions);
      setAssessmentToken(data.assessment_token);
      setSessionId(data.session_id);
      draft.setExpiresAt(data.expires_at);
      setDifficulty(data.difficulty || 1);
      setDifficultyLabel(data.difficultyLabel || "Easy");
      setStage("quiz");
      setIndex(0);
      setAnswers({});
    } catch (error: any) {
      toast("Could not load questions", error.message || "Please try again.");
    } finally {
      setLoading(false);
    }
  }

  const q = questions[index];

  function pick(optIdx: number) {
    if (!q) return;
    setAnswers((a) => ({ ...a, [q.id]: optIdx }));
  }

  function next() {
    if (!q) return;
    if (answers[q.id] === undefined)
      return toast("Pick an option", "Choose one answer to continue.");
    if (index + 1 < questions.length) moveQuestion(index + 1);
    else submit();
  }

  async function submit() {
    setSubmissionError(null);
    setLoading(true);
    try {
      const payload = {
        assessment_token: assessmentToken,
        answers: questions.map((q) => ({
          question_id: q.id,
          selected_index: answers[q.id] ?? -1,
        })),
      };
      const res = await fetch("/api/daily-test/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        const message = data.error || "Your result could not be confirmed. Please retry saving.";
        setSubmissionError({message, restart: res.status === 400 && /assessment.*(?:invalid|expired)/i.test(message)});
        return;
      }
      if (data.alreadyCompleted) {
        draft.discard();
        setResult(data); setQuestions([]); setAnswers({}); setAssessmentToken(""); setStage("done");
        toast("Already completed", "Your first saved assessment remains unchanged.");
        return;
      }
      setQuestions((current) =>
        current.map((q) => ({
          ...q,
          ...data.review?.find((r: any) => r.id === q.id),
        })),
      );
      setResult(data);
      draft.discard();
      setStage("review");
      toast("Done!", `+${data?.xp_earned || 0} XP earned`);
    } catch (error: any) {
      setSubmissionError({message: error.message || "Your result could not be confirmed. Please retry saving.", restart: false});
    } finally {
      setLoading(false);
    }
  }

  const inQuiz = stage === "quiz";
  return (
    <div className="mx-auto max-w-3xl">
      <header className={inQuiz ? "mb-6 flex items-center justify-between gap-3" : "page-header"}>
        <div>
          <p className="eyebrow">Daily assessment</p>
          <h1 ref={startHeading} tabIndex={-1} className={inQuiz ? "sr-only" : "page-title"}>A little practice goes a long way.</h1>
          {!inQuiz && <p className="page-description">
            A focused assessment, shaped around your skills and your next step.
          </p>}
        </div>
        <div className="flex items-center gap-3">
          {stage !== "start" && (
            <Badge tone={diffBadgeTone as any}>
              {difficultyLabel} (Lvl {difficulty})
            </Badge>
          )}
          {!inQuiz && <Link href="/dashboard" className="section-link min-h-[44px]">
            Back
          </Link>}
        </div>
      </header>

      {(stage === "start" || stage === "quiz") && <AssessmentDraftNotice message={draft.message} storageAvailable={draft.storageAvailable} retry={draft.retry} expired={draft.expired} onRetry={draft.retryRestore} onDiscard={discardAssessment} />}

      {stage === "start" && (
        <div className="assessment-start">
          <h2 className="!font-display !text-[28px] !font-bold leading-tight">
            A clearer picture of where you are.
          </h2>
          <p className="mt-3 max-w-prose text-[15px] leading-7 text-muted">
            One assessment each day. Questions focus on your target role and
            adapt to your recent performance, so every check-in has a
            purpose.
          </p>
          <ul className="divided mt-6 border-y border-line">
            {[
              {
                Icon: Target,
                title: "Focused on you",
                text: "Practice the skills that need attention.",
              },
              {
                Icon: Clock3,
                title: "At your own pace",
                text: "No countdown. Open checks expire after two hours.",
              },
              {
                Icon: BookOpen,
                title: "Learn from each answer",
                text: "Review explanations after you finish.",
              },
            ].map(({ Icon, title, text }) => (
              <li key={title} className="flex items-start gap-4 py-4">
                <Icon size={18} className="mt-0.5 shrink-0 text-forest" aria-hidden="true" />
                <div>
                  <h3 className="text-[15px] font-semibold">{title}</h3>
                  <p className="mt-0.5 text-sm leading-6 text-muted">{text}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-5 max-w-prose text-sm leading-6 text-muted">Knowledge checks cover {coverage.covered} of your {coverage.total} learning areas. Specialist skills use <Link href="/careers" className="font-semibold text-moss underline underline-offset-4">practical career activities</Link>. Scores describe knowledge, not workplace competence.</p>
          <Button size="lg" disabled={coverage.covered === 0 || !draft.ready} loading={loading} onClick={start} className="mt-7">
            {loading ? (
              "Preparing your questions…"
            ) : (
              <>
                Begin today’s assessment
                <ArrowRight size={15} />
              </>
            )}
          </Button>
          <p className="mt-3 text-[13px] text-muted">
            Complete the assessment to update your skill scores and earn XP.
          </p>
        </div>
      )}

      {stage === "quiz" && q && (
        <div>
          <div className="mb-8">
            <div className="flex items-center justify-between gap-3 text-sm">
              <p className="font-semibold text-ink">Question {index + 1} of {questions.length}</p>
              <Badge tone="neutral">{q.skill_name}</Badge>
            </div>
            <div
              role="progressbar"
              aria-label="Assessment progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress)}
              className="mt-3 h-1 w-full overflow-hidden rounded-full bg-line"
            >
              <div className="h-full rounded-full bg-forest" style={{ width: `${progress}%` }} />
            </div>
          </div>
          <div ref={questionHeading} role="heading" aria-level={2} tabIndex={-1} className="mb-6 max-w-[65ch] whitespace-pre-wrap text-[19px] font-semibold leading-8 text-ink outline-none sm:text-[20px]" aria-live="polite" aria-atomic="true">
            {q.prompt}
          </div>

          <QuestionOptions
            question={q.prompt}
            options={q.options || []}
            value={answers[q.id]}
            onChange={pick}
            disabled={loading || draft.expired}
          />

          {submissionError && <div role="alert" className="callout mt-6 !block" data-tone="danger">
            <p className="font-semibold">Your result has not been confirmed</p>
            <p className="mt-2">{submissionError.message}</p>
            {submissionError.restart
              ? <Button className="mt-3" variant="soft" onClick={start} loading={loading}>Start a new assessment</Button>
              : <p className="mt-2">Your answers remain in this tab. Use Finish assessment to retry the same submission safely.</p>}
          </div>}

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
              <Button variant="ghost" disabled={loading} onClick={discardAssessment}>Discard assessment</Button>
            </div>
            <Button
              size="lg"
              disabled={loading || draft.expired || answers[q.id] === undefined}
              loading={loading}
              onClick={next}
            >
              {index + 1 < questions.length ? (
                <>
                  Next <ChevronRight className="h-4 w-4" />
                </>
              ) : loading ? (
                "Saving your answers…"
              ) : (
                "Finish assessment"
              )}
            </Button>
          </div>
        </div>
      )}

      {stage === "review" && (
        <div>
          <section className="border-b border-line pb-8" aria-label="Score summary">
            <p className="font-display font-bold text-[72px] leading-none text-ink">
              {result?.correct_count ?? 0}/{result?.total_count ?? 10}
            </p>
            <p className="mt-3 text-[17px] text-ink">
              Correct answers • +{result?.xp_earned ?? 0} XP earned
            </p>
            <div className="mt-3">
              <Badge tone={diffBadgeTone as any}>
                Difficulty: {difficultyLabel}
              </Badge>
            </div>
          </section>

          <section className="mt-8" aria-labelledby="daily-review-heading">
            <h2 id="daily-review-heading" className="text-lg font-semibold">Question Review</h2>
            <ol className="divided mt-2">
              {questions.map((question, qi) => {
                const userAnswer = answers[question.id];
                const isCorrect = userAnswer === question.correct_index;
                return (
                  <li key={qi} className="py-5">
                    <div className="flex items-center justify-between gap-3">
                      <p className={`inline-flex items-center gap-2 text-sm font-semibold ${isCorrect ? "text-forest" : "text-rust"}`}>
                        {isCorrect ? <CheckCircle className="h-[18px] w-[18px]" aria-hidden="true" /> : <XCircle className="h-[18px] w-[18px]" aria-hidden="true" />}
                        {isCorrect ? "Correct" : "Incorrect"}
                      </p>
                      <Badge tone="neutral">{question.skill_name}</Badge>
                    </div>
                    <p className="mt-2 max-w-[65ch] whitespace-pre-wrap text-[16px] font-medium leading-7">{question.prompt}</p>
                    <p className="mt-2 text-sm leading-6 text-muted">
                      Your answer:{" "}
                      <span className="font-semibold text-ink">
                        {question.options[userAnswer]}
                      </span>
                      {!isCorrect &&
                        question.correct_index !== undefined && (
                          <>
                            {" "}
                            • Correct:{" "}
                            <span className="font-semibold text-forest">
                              {question.options[question.correct_index]}
                            </span>
                          </>
                        )}
                    </p>
                    {question.explanation && (
                      <p className="mt-3 max-w-[65ch] rounded-xl bg-paper-soft p-4 text-sm leading-6">
                        {question.explanation}
                      </p>
                    )}
                    {reportsEnabled && <ReportQuestionButton questionId={question.id} sessionId={sessionId} />}
                  </li>
                );
              })}
            </ol>
          </section>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link href="/roadmap" className="primary-link">View updated roadmap</Link>
            <Link href="/progress" className="secondary-link">See learning progress</Link>
            <Link href="/dashboard" className="secondary-link">Dashboard</Link>
          </div>
        </div>
      )}
    </div>
  );
}
