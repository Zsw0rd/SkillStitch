import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { loadCareerRequirements } from "@/lib/careerRequirements";
import { hasKnowledgeCoverage } from "@/lib/careerCatalog";
import { getLearnerSession } from "@/lib/supabase/learner";
import { ProgressHistory } from "./history";
import { AssessmentComparison } from "./assessment-comparison";
import { AIInsightsClient } from "./learning-insights";

export const metadata = { title: "Learning progress · SkillStitch" };

export default async function ProgressPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { client, user } = await getLearnerSession();
  if (!user) redirect("/auth/login?next=%2Fprogress");

  const profileWithRequirements = client.from("profiles")
    .select("onboarded,target_role_id,custom_target_role,career_level,career_focus_skill_ids,roles(name)")
    .eq("id", user.id).maybeSingle().then(async ({ data: profile, error }) => {
      if (error) throw new Error("Could not load your learning profile.");
      if (!profile?.onboarded) redirect("/onboarding");
      return { profile, requirements: await loadCareerRequirements(client, profile) };
    });

  const [{ profile, requirements }, scores, daily, practice, { show }] = await Promise.all([
    profileWithRequirements,
    client.from("user_skill_scores").select("skill_id,score").eq("user_id", user.id),
    client.from("daily_attempts")
      .select("attempt_date,correct_count,total_count,attempt_skill_scores(score,skills(name))")
      .eq("user_id", user.id).order("attempt_date", { ascending: false }).limit(20),
    client.from("practice_attempts").select("score,created_at")
      .eq("user_id", user.id).order("created_at", { ascending: false }).limit(30),
    searchParams,
  ]);

  const role = Array.isArray(profile.roles) ? profile.roles[0] : profile.roles;
  const roleName = profile.custom_target_role || role?.name;
  const scoreBySkill = new Map((scores.data || []).map(row => [row.skill_id, Number(row.score)]));
  const skills = requirements.map(skill => ({ ...skill, score: scoreBySkill.get(skill.skill_id) ?? null }));
  skills.sort((first, second) => {
    if (first.score === null || second.score === null) {
      return Number(first.score === null) - Number(second.score === null);
    }
    return Math.max(0, second.target - second.score) - Math.max(0, first.target - first.score);
  });

  const dailyHistory = (daily.data || []).slice().reverse().map(attempt => ({
    date: attempt.attempt_date,
    score: attempt.total_count > 0 ? Math.round(100 * attempt.correct_count / attempt.total_count) : null,
    skills: Object.fromEntries((attempt.attempt_skill_scores || []).flatMap((row: { score: unknown; skills: { name?: string | null } | { name?: string | null }[] | null }) => {
      const skill = Array.isArray(row.skills) ? row.skills[0] : row.skills;
      return skill?.name ? [[skill.name, Number(row.score)]] : [];
    })),
  }));
  const practiceHistory = (practice.data || []).slice().reverse().map(attempt => ({
    date: attempt.created_at.slice(0, 10),
    score: Number(attempt.score),
  }));

  return (
    <div className="mx-auto max-w-5xl space-y-10">
      <header className="page-header">
        <div>
          <p className="eyebrow">Analytics</p>
          <h1 className="page-title">Learning progress</h1>
          {roleName && <p className="page-description">Learning targets for {roleName}</p>}
        </div>
      </header>

      <section className="scroll-mt-28" aria-labelledby="skill-targets">
        <h2 id="skill-targets" className="section-title">Skills and learning targets</h2>
        <p className="mt-1 text-sm text-muted">Your assessed score for each skill against the level your target role asks for.</p>
        {scores.error ? <p className="callout mt-4" data-tone="warning" role="status">Skill scores could not be loaded.</p>
          : skills.length ? (
            <div className="panel mt-4 overflow-x-auto">
              <table className="data-table">
                <caption className="sr-only">Assessed score and target for each skill</caption>
                <thead><tr>
                  <th scope="col">Skill</th>
                  <th scope="col">Assessed score</th>
                  <th scope="col">Target</th>
                  <th scope="col">Against target</th>
                </tr></thead>
                <tbody>
                  {skills.map(skill => {
                    const assessed = skill.score !== null;
                    const shortfall = assessed ? skill.target - (skill.score as number) : 0;
                    return (
                      <tr key={skill.skill_id}>
                        <th scope="row" className="border-b border-line px-4 py-3 text-left font-semibold">
                          <Link className="text-ink underline decoration-line-strong underline-offset-4 hover:decoration-forest" href={`/roadmap?skill=${encodeURIComponent(skill.skill_id)}#learning-map`}>
                            {skill.skills.name}
                          </Link>
                        </th>
                        <td>
                          <div className="flex min-w-36 items-center gap-3">
                            <span className="w-24 shrink-0 tabular-nums">{!assessed
                              ? hasKnowledgeCoverage(skill.skills.name) ? "Unassessed" : "Practical review"
                              : `${skill.score}%`}</span>
                            {assessed && (
                              <span className="relative hidden h-2 w-24 rounded-full bg-paper-soft sm:block" aria-hidden="true">
                                <span className="absolute inset-y-0 left-0 rounded-full bg-forest" style={{ width: `${Math.min(100, skill.score as number)}%` }} />
                                <span className="absolute -inset-y-0.5 w-0.5 bg-ink" style={{ left: `${Math.min(100, skill.target)}%` }} />
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="tabular-nums">{skill.target}%</td>
                        <td className="text-muted">{!assessed ? "Not assessed yet" : shortfall > 0 ? `${shortfall} points below target` : "Target met"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : <Link href="/careers" className="section-link mt-3">Choose a career to see your skill targets</Link>}
      </section>

      <ProgressHistory daily={dailyHistory} practice={practiceHistory} dailyUnavailable={!!daily.error} practiceUnavailable={!!practice.error} />
      <div id="assessment-comparison" className="scroll-mt-28">
        <Suspense fallback={<p className="text-sm text-muted" role="status">Loading assessment comparison…</p>}>
          <AssessmentComparison client={client} user={user} />
        </Suspense>
      </div>
      <AIInsightsClient hasRole={!!profile.target_role_id} initiallyOpen={show === "insights"} />
    </div>
  );
}
