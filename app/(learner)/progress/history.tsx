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

// Forest, sage, sand and muted neutrals; series are also told apart by dash pattern.
const colors = ["#234d43", "#397065", "#8a7a63", "#6f8f82", "#5f6863", "#b6a58d"];
const dashes = [undefined, "6 3", "2 3", "10 3 2 3", "4 4", "1 4"];
const tick = { fontSize: 12, fill: "#5f6863" };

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
  const scored = isSkillTrend ? [] : history.map(attempt => attempt.score as number);
  const latest = scored.length ? scored[scored.length - 1] : null;
  const average = scored.length ? Math.round(scored.reduce((total, value) => total + value, 0) / scored.length) : null;
  const best = scored.length ? Math.max(...scored) : null;
  const chartLabel = isSkillTrend ? "Skill scores over time, in percent" : `${isPractice ? "Practice" : "Daily"} scores over time, in percent`;

  return (
    <section aria-labelledby="assessment-history">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="assessment-history" className="section-title">Assessment history</h2>
          <p className="mt-1 text-sm text-muted">Scores as a percentage of answers correct, oldest to newest.</p>
        </div>
        <select
          aria-label="Assessment history view"
          value={view}
          onChange={event => setView(event.target.value as View)}
          className="min-h-11 rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink focus:border-forest focus:outline-none focus:ring-2 focus:ring-forest/15"
        >
          {views.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>
      {unavailable ? <p className="callout mt-4" data-tone="warning" role="status">Assessment history could not be loaded.</p>
        : history.length ? (
          <div className="panel mt-4 p-4 sm:p-6">
            {!isSkillTrend && (
              <dl className="mb-5 grid grid-cols-3 gap-4 border-b border-line pb-5">
                <div className="stat"><dt className="stat-label">Latest</dt><dd className="stat-value">{latest}%</dd></div>
                <div className="stat"><dt className="stat-label">Average ({scored.length})</dt><dd className="stat-value">{average}%</dd></div>
                <div className="stat"><dt className="stat-label">Best</dt><dd className="stat-value">{best}%</dd></div>
              </dl>
            )}
            <div className="h-64 min-w-0 sm:h-80" role="img" aria-label={`${chartLabel}. ${isSkillTrend ? "Open the table below for values." : `Latest ${latest} percent, average ${average} percent, best ${best} percent.`}`}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={history} margin={{ top: 4, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid stroke="#e3ded6" vertical={false} />
                  <XAxis dataKey="date" tick={tick} tickLine={false} axisLine={{ stroke: "#d3ccc1" }} minTickGap={24} />
                  <YAxis domain={[0, 100]} width={44} tick={tick} tickLine={false} axisLine={false} tickFormatter={value => `${value}%`} />
                  <Tooltip
                    formatter={value => `${value}%`}
                    contentStyle={{ background: "#fdfbf8", border: "1px solid #e3ded6", borderRadius: 12, fontSize: 13, color: "#202723", boxShadow: "none" }}
                    labelStyle={{ color: "#5f6863", fontWeight: 600 }}
                  />
                  {isSkillTrend && <Legend wrapperStyle={{ fontSize: 12, color: "#5f6863" }} />}
                  {isSkillTrend
                    ? skillNames.map((name, index) => (
                      <Line key={name} name={name} dataKey={(attempt: DailyScore) => attempt.skills[name]}
                        stroke={colors[index % colors.length]} strokeDasharray={dashes[index % dashes.length]} strokeWidth={2} dot={{ r: 3 }} connectNulls />
                    )) : <Line name="Score" dataKey="score" stroke={colors[0]} strokeWidth={2.5} dot={{ r: 3 }} />}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <details className="mt-4">
              <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold text-moss">View as table</summary>
              <div className="mt-2 max-h-72 overflow-auto">
                <table className="data-table">
                  <caption className="sr-only">{chartLabel}</caption>
                  <thead><tr>
                    <th scope="col">Date</th>
                    {isSkillTrend ? skillNames.map(name => <th key={name} scope="col">{name}</th>) : <th scope="col">Score</th>}
                  </tr></thead>
                  <tbody>
                    {[...history].reverse().map((attempt, index) => (
                      <tr key={`${attempt.date}-${index}`}>
                        <th scope="row" className="border-b border-line px-4 py-3 text-left font-medium">{attempt.date}</th>
                        {isSkillTrend
                          ? skillNames.map(name => <td key={name}>{(attempt as DailyScore).skills[name] === undefined ? "—" : `${(attempt as DailyScore).skills[name]}%`}</td>)
                          : <td>{attempt.score}%</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </div>
        ) : (
          <div className="panel mt-4 p-6 text-sm text-muted">
            {isPractice ? "Complete a practice test" : "Complete a daily assessment"} to see your scores here.{" "}
            <Link className="section-link" href={isPractice ? "/practice-test" : "/daily-test"}>
              {isPractice ? "Open the practice lab" : "Open daily assessment"}
            </Link>
          </div>
        )}
    </section>
  );
}
