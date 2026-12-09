import Link from "next/link";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { summarizeAttempts } from "@/lib/assessmentPerformance";
import { getProWorkspaceAccess } from "@/lib/proWorkspace";

const day = 24 * 60 * 60 * 1000;

export async function AssessmentComparison({ client, user }: { client: SupabaseClient; user: User }) {
  const { allowed, unavailable } = await getProWorkspaceAccess(client, user);
  if (!allowed) {
    return (
      <section className="panel p-5 sm:p-6" aria-labelledby="assessment-comparison-title">
        <h2 id="assessment-comparison-title" className="section-title">30-day accuracy comparison</h2>
        {unavailable ? <p className="mt-3 text-sm text-muted" role="status">Detailed comparisons are currently unavailable. You can still view your assessment history.</p>
          : <p className="mt-3 text-sm text-muted"><Link href="/pricing" className="section-link">Explore StitchUp</Link> to compare accuracy across two 30-day periods.</p>}
      </section>
    );
  }

  const now = Date.now();
  const currentStart = new Date(now - 30 * day).toISOString();
  const previousStart = new Date(now - 60 * day).toISOString();
  const [daily, practice] = await Promise.all([
    client.from("daily_attempts").select("completed_at,correct_count,total_count")
      .eq("user_id", user.id).gte("completed_at", previousStart),
    client.from("practice_attempts").select("created_at,correct_count,total_count")
      .eq("user_id", user.id).gte("created_at", previousStart),
  ]);
  const tracks = [
    { name: "Daily assessments", read: daily, attempts: (daily.data || []).map(row => ({ ...row, date: row.completed_at })) },
    { name: "Practice tests", read: practice, attempts: (practice.data || []).map(row => ({ ...row, date: row.created_at })) },
  ];

  return (
    <section aria-labelledby="assessment-comparison-title">
      <h2 id="assessment-comparison-title" className="section-title">30-day accuracy comparison</h2>
      <p className="mt-1 text-sm text-muted">Compare the last 30 days with the 30 days before them. Accuracy is the share of answers you got right.</p>
      <dl className="panel mt-4 grid divide-y divide-line sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        {tracks.map(({ name, read, attempts }) => {
          const current = summarizeAttempts(attempts.filter(attempt => attempt.date >= currentStart));
          const previous = summarizeAttempts(attempts.filter(attempt => attempt.date < currentStart));
          const difference = current.accuracy !== null && previous.accuracy !== null ? current.accuracy - previous.accuracy : null;
          return <div key={name} className="p-5 sm:p-6">
            <dt className="text-sm font-semibold text-ink">{name} <span className="font-normal text-muted">· accuracy, last 30 days</span></dt>
            {read.error ? <dd className="mt-2 text-sm text-muted" role="status">Scores could not be loaded.</dd> : <>
              <dd className="mt-2 font-display font-bold text-5xl leading-none text-forest">{current.accuracy === null ? "—" : `${current.accuracy}%`}</dd>
              <dd className="mt-2 text-sm text-muted">{current.completed} completed · {current.correct} of {current.questions} answers correct</dd>
              <dd className="mt-2 text-sm text-muted">{difference === null
                ? "Complete assessments in both periods to see a change."
                : `${difference > 0 ? "+" : ""}${difference} percentage points from ${previous.accuracy}% in the previous period`}</dd>
            </>}
          </div>;
        })}
      </dl>
    </section>
  );
}
