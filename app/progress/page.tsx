import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AppShell } from "@/components/AppShell";
import { loadCareerRequirements } from "@/lib/careerRequirements";
import { hasKnowledgeCoverage } from "@/lib/careerCatalog";
import { createClient } from "@/lib/supabase/server";
import { ProgressHistory } from "./history";
import { AssessmentComparison } from "./assessment-comparison";
import { AIInsightsClient } from "./learning-insights";

export const metadata = { title: "Learning progress · SkillStitch" };

export default async function ProgressPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) redirect("/auth/login?next=%2Fprogress");

  const { data: profile, error: profileError } = await client.from("profiles")
    .select("full_name,onboarded,target_role_id,custom_target_role,career_level,career_focus_skill_ids,roles(name)")
    .eq("id", user.id).maybeSingle();
  if (profileError) throw new Error("Could not load your learning profile.");
  if (!profile?.onboarded) redirect("/onboarding");

  const [requirements, scores, daily, practice] = await Promise.all([
    loadCareerRequirements(client, profile),
    client.from("user_skill_scores").select("skill_id,score").eq("user_id", user.id),
    client.from("daily_attempts")
      .select("attempt_date,correct_count,total_count,attempt_skill_scores(score,skills(name))")
      .eq("user_id", user.id).order("attempt_date", { ascending: false }).limit(20),
    client.from("practice_attempts").select("score,created_at")
      .eq("user_id", user.id).order("created_at", { ascending: false }).limit(30),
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
    skills: Object.fromEntries((attempt.attempt_skill_scores || []).flatMap(row => {
      const skill = Array.isArray(row.skills) ? row.skills[0] : row.skills;
      return skill?.name ? [[skill.name, Number(row.score)]] : [];
    })),
  }));
  const practiceHistory = (practice.data || []).slice().reverse().map(attempt => ({
    date: attempt.created_at.slice(0, 10),
    score: Number(attempt.score),
  }));

  return (
    <AppShell displayName={profile.full_name || user.email || "Learner"}>
      <div className="mx-auto max-w-5xl space-y-7">
        <header>
          <h1 className="page-title">Learning progress</h1>
          {roleName && <p className="page-description">Learning targets for {roleName}</p>}
        </header>

        <section className="panel p-5 sm:p-6" aria-labelledby="skill-targets">
          <h2 id="skill-targets" className="text-lg font-semibold">Skills and learning targets</h2>
          {scores.error ? <p className="mt-3 text-sm text-muted" role="status">Skill scores could not be loaded.</p>
            : skills.length ? (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead><tr className="border-b border-line">
                    <th scope="col" className="py-2 pr-3">Skill</th>
                    <th scope="col" className="py-2 pr-3">Assessed score</th>
                    <th scope="col" className="py-2">Target</th>
                  </tr></thead>
                  <tbody className="divide-y divide-line">
                    {skills.map(skill => (
                      <tr key={skill.skill_id}>
                        <th scope="row" className="py-3 pr-3 font-medium">
                          <Link className="underline underline-offset-4" href={`/roadmap?skill=${encodeURIComponent(skill.skill_id)}#learning-map`}>
                            {skill.skills.name}
                          </Link>
                        </th>
                        <td className="py-3 pr-3">{skill.score === null
                          ? hasKnowledgeCoverage(skill.skills.name) ? "Unassessed" : "Practical review"
                          : `${skill.score}%`}</td>
                        <td className="py-3">{skill.target}%</td>
                      </tr>
                    ))}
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
        <AIInsightsClient hasRole={!!profile.target_role_id} initiallyOpen={(await searchParams).show === "insights"} />
      </div>
    </AppShell>
  );
}
