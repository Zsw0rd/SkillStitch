import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { SubscriptionUpgrade } from "@/components/SubscriptionUpgrade";
import { loadProWorkspace } from "@/lib/proWorkspace";
import { loadCareerRequirements } from "@/lib/careerRequirements";
import { summarizeAttempts } from "@/lib/assessmentPerformance";

export const metadata = { title: "Performance analytics · SkillStitch" };
const day = 24 * 60 * 60 * 1000;

export default async function PerformancePage() {
  const { client, user, displayName, allowed, unavailable } = await loadProWorkspace("/performance");
  if (!allowed) return <AppShell displayName={displayName}><SubscriptionUpgrade feature="Performance analytics" description="Review accuracy trends and see where your assessed skills sit against your career targets." unavailable={unavailable} /></AppShell>;

  const now = Date.now();
  const currentStart = new Date(now - 30 * day).toISOString();
  const previousStart = new Date(now - 60 * day).toISOString();
  const [profile, scores, daily, practice] = await Promise.all([
    client.from("profiles").select("target_role_id,career_level,career_focus_skill_ids").eq("id", user.id).maybeSingle(),
    client.from("user_skill_scores").select("skill_id,score").eq("user_id", user.id),
    client.from("daily_attempts").select("completed_at,correct_count,total_count").eq("user_id", user.id).gte("completed_at", previousStart).order("completed_at", { ascending: false }),
    client.from("practice_attempts").select("created_at,correct_count,total_count").eq("user_id", user.id).gte("created_at", previousStart).order("created_at", { ascending: false }),
  ]);
  if ([profile, scores, daily, practice].some(result => result.error)) throw new Error("Could not load assessment performance.");
  const tracks = [
    { name: "Daily assessments", attempts: (daily.data || []).map(row => ({ ...row, date: row.completed_at })) },
    { name: "Practice assessments", attempts: (practice.data || []).map(row => ({ ...row, date: row.created_at })) },
  ].map(({ name, attempts }) => ({
    name,
    current: summarizeAttempts(attempts.filter(attempt => attempt.date >= currentStart)),
    previous: summarizeAttempts(attempts.filter(attempt => attempt.date < currentStart)),
  }));
  const requirements = profile.data ? await loadCareerRequirements(client, profile.data) : [];
  const attained = new Map((scores.data || []).map(row => [row.skill_id, Number(row.score)]));
  const targets = requirements.map(requirement => ({ ...requirement, score: attained.get(requirement.skill_id) ?? null }))
    .sort((first, second) => (second.target - (second.score ?? 0)) - (first.target - (first.score ?? 0)));

  return <AppShell displayName={displayName}>
    <article className="mx-auto max-w-4xl space-y-6">
      <header>
        <h1 className="page-title">Performance analytics</h1>
        <p className="mt-3 text-sm text-muted">Compare the last 30 days with the previous 30 days. Accuracy uses the total number of correct answers divided by the number of questions answered.</p>
      </header>
      <div className="grid gap-4 sm:grid-cols-2">
        {tracks.map(({ name, current, previous }) => {
          const difference = current.accuracy !== null && previous.accuracy !== null ? current.accuracy - previous.accuracy : null;
          return <section key={name} className="panel p-5 sm:p-7">
            <h2 className="text-lg font-semibold">{name}</h2>
            <p className="mt-3 text-3xl font-semibold">{current.accuracy === null ? "—" : `${current.accuracy}%`}</p>
            <p className="mt-2 text-sm text-muted">{current.completed} completed · {current.correct} of {current.questions} answers correct</p>
            <p className="mt-2 text-sm text-muted">{difference === null ? "Complete assessments in both periods to see a change." : `${difference > 0 ? "+" : ""}${difference} percentage points from ${previous.accuracy}% in the previous period`}</p>
          </section>;
        })}
      </div>
      <section className="panel p-5 sm:p-7" aria-labelledby="skill-targets">
        <h2 id="skill-targets" className="text-lg font-semibold">Skill scores and learning targets</h2>
        {targets.length ? <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-line"><th scope="col" className="py-2 pr-3">Skill</th><th scope="col" className="py-2 pr-3">Assessed score</th><th scope="col" className="py-2">Career target</th></tr></thead>
            <tbody className="divide-y divide-line">{targets.map(row => <tr key={row.skill_id}>
              <th scope="row" className="py-3 pr-3 font-medium"><Link className="underline underline-offset-4" href={`/roadmap?skill=${encodeURIComponent(row.skill_id)}`}>{row.skills.name}</Link></th>
              <td className="py-3 pr-3">{row.score === null ? "Unassessed" : `${row.score}%`}</td>
              <td className="py-3">{row.target}%</td>
            </tr>)}</tbody>
          </table>
        </div> : <Link href="/careers" className="secondary-link mt-4">Choose a career to see skill targets</Link>}
      </section>
    </article>
  </AppShell>;
}
