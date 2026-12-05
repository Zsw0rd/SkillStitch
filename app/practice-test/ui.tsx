"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/toast/bus";
import { Progress } from "@/components/ui/progress";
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

export function PracticeTestClient({ ownerId, contextKey, recentAttempts, skillNames, focus }: Props) {
  const [stage, setStage] = useState<"start" | "quiz" | "done">(
    "start",
  );
  const [loading, setLoading] = useState(false);
  const [questions, setQuestions] = useState<PracticeQuestion[]>([]);
  const [assessmentToken, setAssessmentToken] = useState("");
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
    setQuestions(session.questions); setAssessmentToken(saved.token); setAnswers(saved.answers);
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
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
    >
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 ref={startHeading} tabIndex={-1} className="page-title">{focus ? `Practice ${focus.name}` : "The practice lab."}</h1>
            <Badge tone="neutral">Practice</Badge>
          </div>
          <p className="mt-2 text-sm text-muted">
            {focus ? "A short knowledge check on one skill." : "Practice across your roadmap skills and use the feedback to choose what to study next."}
          </p>
        </div>
        {stage === "start" && !focus && (
          <div className="flex items-center gap-3">
            <div className="text-sm text-muted">Difficulty:</div>
            <Badge tone={diffTone as any}>{DIFF_LABELS[difficulty]}</Badge>
          </div>
        )}
      </div>

      {(stage === "start" || stage === "quiz") && <AssessmentDraftNotice message={draft.message} storageAvailable={draft.storageAvailable} retry={draft.retry} expired={draft.expired} onRetry={draft.retryRestore} onDiscard={discardSession} />}

      {/* Start Screen */}
      {stage === "start" && !loading && (
        <div className="mt-8 space-y-4">
          {!focus && <div className="grid sm:grid-cols-3 gap-3">
            <Card className="bg-paper-soft">
              <CardContent className="p-5 text-center">
                <div className="text-2xl font-bold text-forest">
                  {recentAttempts.length}
                </div>
                <div className="text-xs text-muted mt-1">Recent sessions</div>
              </CardContent>
            </Card>
            <Card className="bg-paper-soft">
              <CardContent className="p-5 text-center">
                <div className="text-2xl font-bold text-sky">
                  {avgScore != null ? `${avgScore}%` : "—"}
                </div>
                <div className="text-xs text-muted mt-1">Recent average</div>
              </CardContent>
            </Card>
            <Card className="bg-paper-soft">
              <CardContent className="p-5 text-center">
                <div className="text-2xl font-bold text-amber-800">
                  {DIFF_LABELS[difficulty]}
                </div>
                <div className="text-xs text-muted mt-1">
                  Adaptive difficulty
                </div>
              </CardContent>
            </Card>
          </div>}

          <Card>
            <CardContent className="p-8 text-center !bg-[#e8eddc] rounded-2xl">
              <Dumbbell className="w-12 h-12 text-muted mx-auto" />
              <h3 className="mt-4 text-lg font-semibold">
                {focus ? "Six questions and a review" : "Practice your roadmap skills"}
              </h3>
              <p className="mt-2 text-sm text-muted max-w-md mx-auto">
                {focus ? "Difficulty uses your saved score for this skill. Review your answers after submitting, then try again or practice the task." : "Each session adapts to your recent results and updates your skill profile."}
                {!focus && skillNames.length > 0 && (
                  <span className="block mt-2 text-xs text-muted">
                    Skills: {skillNames.join(", ")}
                  </span>
                )}
              </p>

              <Button disabled={!skillNames.length || !draft.ready} onClick={startTest} className="mt-6">
                <Sparkles className="w-4 h-4" />
                {focus ? "Start focused practice" : "Start a practice session"}
              </Button>
              {focus && <div><Link href="/careers/job-gap" prefetch={false} className="section-link mt-4">Back to job gap analysis</Link></div>}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Loading */}
      {loading && stage === "start" && (
        <div className="mt-8">
          <Card>
            <CardContent className="p-8 text-center">
              <Loader2 className="w-8 h-8 animate-spin text-forest mx-auto" />
              <div className="mt-4 text-sm text-muted">
                Preparing questions...
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Quiz */}
      {stage === "quiz" && q && (
        <div className="mt-8 space-y-5">
          <div className="flex items-center justify-between">
            <div className="text-sm text-muted">
              Question {index + 1} of {questions.length}
            </div>
            <Badge tone={diffTone as any}>{DIFF_LABELS[difficulty]}</Badge>
          </div>
          <Progress value={progress} />

          <Card>
            <CardContent className="p-6">
              <div ref={questionHeading} role="heading" aria-level={2} tabIndex={-1} className="text-lg font-medium" aria-live="polite" aria-atomic="true">{q.prompt}</div>
              <div className="mt-6">
                <QuestionOptions
                  question={q.prompt}
                  options={q.options || []}
                  value={answers[q.id]}
                  onChange={(i) => setAnswers((a) => ({ ...a, [q.id]: i }))}
                  disabled={loading || draft.expired}
                />
              </div>

              {submissionError && <div role="alert" className="mt-5 rounded-xl border border-rust/30 bg-peach p-4 text-sm text-ink"><p className="font-semibold">Your result has not been confirmed</p><p className="mt-2">{submissionError.message}</p>{submissionError.restart ? <Button variant="soft" className="mt-3" onClick={startTest} loading={loading}>Start a new session</Button> : <p className="mt-2">Your answers remain in this tab. Use Finish session to retry the same submission safely.</p>}</div>}

              <div className="flex flex-wrap items-center gap-2 mt-6">
                <Button
                  variant="ghost"
                  disabled={index === 0 || loading}
                  onClick={() => moveQuestion(Math.max(0, index - 1))}
                >
                  <ArrowLeft size={14} />
                  Previous
                </Button>
                <span className="flex-1" />
                <Button variant="ghost" disabled={loading} onClick={discardSession}>
                  Discard session
                </Button>
                <Button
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
                  <ArrowRight className="w-4 h-4" />
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Results */}
      {stage === "done" && result && (
        <div className="mt-8 space-y-5">
          <Card className="border-emerald-500/20 bg-gradient-to-br from-emerald-500/5 to-paper">
            <CardContent className="p-8 text-center">
              <h2 ref={resultHeading} tabIndex={-1} className="text-lg font-semibold mb-3">Practice results</h2>
              <div
                className={`text-6xl font-bold ${result.score >= 60 ? "text-forest" : "text-rust"}`}
              >
                {result.score}%
              </div>
              <div className="text-lg font-medium mt-2">
                {result.correct_count}/{result.total_count} correct
              </div>
              <div className="mt-2 flex items-center justify-center gap-3 text-sm text-muted">
                <span>+{result.xp_earned} XP</span>
                <span>•</span>
                <span>Level {result.level}</span>
              </div>
              {result.newSkillsAdded?.length > 0 && (
                <div className="mt-3 flex items-center justify-center gap-2">
                  <TrendingUp className="w-4 h-4 text-forest" />
                  <span className="text-sm text-forest">
                    New skills unlocked: {result.newSkillsAdded.join(", ")}
                  </span>
                </div>
              )}
              <Badge
                tone={
                  result.score >= 80
                    ? "good"
                    : result.score >= 60
                      ? "warn"
                      : "bad"
                }
                className="mt-3"
              >
                {result.correct_count === result.total_count ? "All answers correct" : "Review your missed answers"}
              </Badge>
            </CardContent>
          </Card>

          <PracticeFeedback questions={questions} answers={answers} focused={Boolean(focus)} />

          <div className="flex flex-wrap gap-3">
            <Button onClick={startTest}>
              <Dumbbell className="w-4 h-4" />
              Retry practice
            </Button>
            {focus && <Link href="/careers/job-gap" prefetch={false} className="secondary-link">Return to job gap analysis</Link>}
            {focus?.name === "SQL Fundamentals" && <Link href="/practical/sql" className="secondary-link">Apply it in the SQL sandbox</Link>}
            {focus?.name === "Spreadsheet Analysis" && <Link href="/practical/spreadsheet" className="secondary-link">Apply it in spreadsheet practice</Link>}
            <Link
              href="/skill-passport"
              prefetch={false}
              className="secondary-link"
            >
              <TrendingUp className="w-4 h-4" />
              Open Skill Passport
            </Link>
          </div>
        </div>
      )}
    </motion.div>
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
