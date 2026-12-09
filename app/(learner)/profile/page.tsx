import { redirect } from "next/navigation";
import { getLearnerSession } from "@/lib/supabase/learner";
import { ProfileEditor } from "./ui";
import Link from "next/link";
import { canMentor, isAdministrator } from "@/lib/auth/staff";
import { loadCareerRequirements } from "@/lib/careerRequirements";

export default async function ProfilePage() {
  const { client: supabase, user } = await getLearnerSession();
  if (!user) redirect("/auth/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("*, roles(name)")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile) redirect("/onboarding");

  const [{ data: roles }, { data: staff }, { data: skills }, roleSkills, { data: userScores }, { data: stats }, { data: attempts }] = await Promise.all([
    supabase.from("roles").select("id,name").order("name"),
    supabase.from("admin_users").select("admin_role").eq("id", user.id).maybeSingle(),
    supabase.from("skills").select("id,name").order("name"),
    loadCareerRequirements(supabase, profile),
    supabase.from("user_skill_scores").select("skill_id, score, skills(name)").eq("user_id", user.id),
    supabase.from("user_stats").select("xp, level, streak").eq("user_id", user.id).maybeSingle(),
    supabase.from("daily_attempts")
      .select("attempt_date, correct_count, total_count, attempt_skill_scores(score, skills(name))")
      .eq("user_id", user.id).order("attempt_date", { ascending: true }).limit(20),
  ]);

  return (
    <div className="mx-auto max-w-4xl">
      <header className="page-header">
        <div>
          <p className="eyebrow mb-2">Your story, so far</p>
          <h1 className="page-title">Your learning profile.</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3"><Link href="/account" className="secondary-link">Account & privacy ↗</Link><Link href="/resume" className="secondary-link">
          Update from your resume ↗
        </Link></div>
      </header>
      {canMentor(staff?.admin_role) && <div className="callout mb-8 flex-wrap items-center gap-x-4 gap-y-2"><p className="text-sm text-muted">Your staff workspaces</p>{isAdministrator(staff?.admin_role) && <Link href="/admin/dashboard" className="section-link min-h-11">Administration ↗</Link>}<Link href="/admin/mentor" className="section-link min-h-11">Mentoring ↗</Link></div>}
      <ProfileEditor
        initial={profile}
        roles={roles || []}
        skills={skills || []}
        userId={user.id}
        roleSkills={roleSkills || []}
        userScores={userScores || []}
        stats={stats}
        attemptHistory={attempts || []}
      />
    </div>
  );
}
