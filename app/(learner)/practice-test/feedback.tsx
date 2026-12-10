"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle, XCircle } from "lucide-react";
import { ReportQuestionButton } from "@/components/learning/ReportQuestionButton";
import { focusedPracticeHref } from "@/lib/focusedPractice";

export type PracticeQuestion = {
  id: string; prompt: string; options: string[]; difficulty: number; skill_name: string;
  skill_id?: string; source_url?: string; correct_index?: number; selected_index?: number; explanation?: string; selected_feedback?: string;
};

export function PracticeFeedback({ questions, answers, focused, reportsEnabled = false, sessionId }: {
  reportsEnabled?: boolean;
  sessionId?: string;
  questions: PracticeQuestion[];
  answers: Record<string, number>;
  focused: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const reviewed = questions.flatMap(question => {
    if (question.correct_index === undefined) return [];
    const selected = question.selected_index ?? answers[question.id];
    return [{ question, selected, correctIndex: question.correct_index, correct: selected === question.correct_index }];
  });
  const missed = reviewed.filter(item => !item.correct);
  const strengths = reviewed.filter(item => item.correct);
  const visible = showAll || !missed.length ? [...missed, ...strengths] : missed;
  const bySkill = new Map<string, { name: string; id?: string; correct: number; total: number }>();
  for (const item of reviewed) {
    const key = item.question.skill_id || item.question.skill_name;
    const skill = bySkill.get(key) || { name: item.question.skill_name, id: item.question.skill_id, correct: 0, total: 0 };
    skill.total++;
    if (item.correct) skill.correct++;
    bySkill.set(key, skill);
  }
  const skillResults = [...bySkill.values()].sort((left, right) => (right.total - right.correct) - (left.total - left.correct));

  return <section aria-labelledby="practice-review">
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <h2 id="practice-review" className="text-lg font-semibold">Question Review</h2>
      {missed.length > 0 && strengths.length > 0 && <button type="button" aria-pressed={showAll} onClick={() => setShowAll(!showAll)} className="section-link min-h-[44px]">
        {showAll ? "Show missed answers only" : "Show all answers"}
      </button>}
    </div>
    {reviewed.length ? <>
      <p className="mt-1 max-w-prose text-sm leading-6 text-muted">{missed.length ? "Start with the missed questions. Compare your reasoning with the explanation before you retry." : "All of your answers were correct. Read the explanations to check your reasoning."}</p>
      {skillResults.length > 1 && <ul aria-label="Results by skill" className="divided mt-4 rounded-xl border border-line bg-surface">
        {skillResults.map(skill => <li key={skill.id || skill.name} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
          <span>{skill.name} · {skill.correct}/{skill.total} correct</span>
          {!focused && skill.id && skill.correct < skill.total && <Link href={focusedPracticeHref(skill.id)} className="section-link">Practice {skill.name}</Link>}
        </li>)}
      </ul>}
      <ul className="divided mt-2">
        {visible.map(({ question, selected, correct, correctIndex }) => <li key={question.id} className="py-5 text-sm">
          <p className={`inline-flex items-center gap-2 text-[13px] font-semibold ${correct ? "text-forest" : "text-rust"}`}>
            {correct ? <CheckCircle className="h-4 w-4" aria-hidden="true" /> : <XCircle className="h-4 w-4" aria-hidden="true" />}
            <span>{correct ? "Correct" : "Review this answer"} · {question.skill_name}</span>
          </p>
          <h3 className="mt-2 max-w-[65ch] whitespace-pre-wrap text-[16px] font-semibold leading-7">{question.prompt}</h3>
          <dl className="mt-3 space-y-1.5 leading-6">
            <div><dt className="inline font-semibold">Your answer</dt> <dd className="inline">{question.options[selected] || "Unanswered"}</dd></div>
            {!correct && <div><dt className="inline font-semibold">Correct answer</dt> <dd className="inline">{question.options[correctIndex]}</dd></div>}
          </dl>
          {question.selected_feedback && <p className="mt-3 max-w-[65ch] rounded-xl bg-paper-soft p-3.5 leading-6">{question.selected_feedback}</p>}
          {question.explanation && <p className="mt-3 max-w-[65ch] leading-6">{question.explanation}</p>}
          {question.source_url?.startsWith("https://") && <a href={question.source_url} target="_blank" rel="noopener noreferrer" className="section-link mt-3">Review the concept <span className="sr-only">(opens in a new tab)</span></a>}
          {reportsEnabled && <ReportQuestionButton questionId={question.id} sessionId={sessionId} />}
        </li>)}
      </ul>
    </> : <p className="mt-3 text-sm text-muted">Question-level feedback is unavailable for this result.</p>}
  </section>;
}
