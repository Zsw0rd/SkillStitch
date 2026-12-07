"use client";

import { useState } from "react";
import Link from "next/link";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type Score = { date: string; score: number | null };
type DailyScore = Score & { skills: Record<string, number> };

const views = [
  { value: "daily", label: "Daily scores" },
  { value: "practice", label: "Practice scores" },
  { value: "skills", label: "Skill trends" },
] as const;
type View = typeof views[number]["value"];

const colors = ["#32634b", "#3f617e", "#bd482c", "#8049a0", "#86672a", "#b64d4d"];

export function ProgressHistory({ daily, practice, dailyUnavailable, practiceUnavailable }: {
  daily: DailyScore[];
  practice: Score[];
  dailyUnavailable: boolean;
  practiceUnavailable: boolean;
}) {
  const [view, setView] = useState<View>("daily");
  const isPractice = view === "practice";
  const isSkillTrend = view === "skills";
  const unavailable = isPractice ? practiceUnavailable : dailyUnavailable;
  const skillNames = [...new Set(daily.flatMap(attempt => Object.keys(attempt.skills)))];
  const history = isSkillTrend ? daily.filter(attempt => Object.keys(attempt.skills).length)
    : (isPractice ? practice : daily).filter(attempt => attempt.score !== null);

  return (
    <section className="panel p-5 sm:p-6" aria-labelledby="assessment-history">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="assessment-history" className="text-lg font-semibold">Assessment history</h2>
        <select
          aria-label="Assessment history view"
          value={view}
          onChange={event => setView(event.target.value as View)}
          className="rounded-lg border border-line bg-paper px-3 py-2 text-sm"
        >
          {views.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>
      {unavailable ? <p className="mt-3 text-sm text-muted" role="status">Assessment history could not be loaded.</p>
        : history.length ? (
          <div className="mt-4 h-64 min-w-0 sm:h-80">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={history} margin={{ right: 12 }}>
                <CartesianGrid stroke="#dddfd5" strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={24} />
                <YAxis domain={[0, 100]} width={36} tick={{ fontSize: 11 }} />
                <Tooltip formatter={value => `${value}%`} />
                {isSkillTrend && <Legend />}
                {isSkillTrend
                  ? skillNames.map((name, index) => (
                    <Line key={name} name={name} dataKey={(attempt: DailyScore) => attempt.skills[name]}
                      stroke={colors[index % colors.length]} strokeWidth={2} connectNulls />
                  )) : <Line name="Score" dataKey="score" stroke={colors[0]} strokeWidth={2} />}
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted">
            {isPractice ? "Complete a practice test" : "Complete a daily assessment"} to see your scores here.{" "}
            <Link className="section-link" href={isPractice ? "/practice-test" : "/daily-test"}>
              {isPractice ? "Open the practice lab" : "Open daily assessment"}
            </Link>
          </p>
        )}
    </section>
  );
}
