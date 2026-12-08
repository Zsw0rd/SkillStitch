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
    <div className="max-w-4xl mx-auto">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow mb-3">Your story, so far</p>
          <h1 className="page-title">Your learning profile.</h1>
        </div>
        <div className="flex flex-wrap items-center gap-4"><Link href="/account" className="secondary-link !text-xs">Account & privacy ↗</Link><Link href="/resume" className="secondary-link !text-xs">
          Update from your resume ↗
        </Link></div>
      </div>
      {canMentor(staff?.admin_role) && <div className="panel p-5 mb-6 flex flex-wrap items-center gap-4"><p className="text-xs text-muted">Your staff workspaces</p>{isAdministrator(staff?.admin_role) && <Link href="/admin/dashboard" className="secondary-link">Administration ↗</Link>}<Link href="/admin/mentor" className="secondary-link">Mentoring ↗</Link></div>}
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
