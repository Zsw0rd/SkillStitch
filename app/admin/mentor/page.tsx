import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { AdminShell } from "@/components/AdminShell";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { MentorDashboardCharts } from "./charts";

export default async function MentorPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const { data: adminUser } = await supabase
    .from("admin_users")
    .select("admin_role, display_name")
    .eq("id", user.id)
    .maybeSingle();

  if (!adminUser) redirect("/dashboard");

  // Fetch assigned students · your mentoring circle
  const { data: assignments } = await supabase
    .from("mentor_assignments")
    .select("user_id")
    .eq("mentor_id", user.id);

  const studentIds = (assignments || []).map((a: any) => a.user_id);

  let students: any[] = [];
  let avgSkillData: { skill: string; avgScore: number }[] = [];
  let studentProgressData: { name: string; xp: number; level: number }[] = [];

  if (studentIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select(
        "id, full_name, course, education_level, user_type, target_role_id, custom_target_role, roles(name)",
      )
      .in("id", studentIds);

    const { data: scores } = await supabase
      .from("user_skill_scores")
      .select("user_id, score, skill_id, skills(name)")
      .in("user_id", studentIds);

    const { data: stats } = await supabase
      .from("user_stats")
      .select("user_id, xp, level, streak")
      .in("user_id", studentIds);

    const { data: attempts } = await supabase
      .from("daily_attempts")
      .select("user_id, correct_count, total_count, created_at")
      .in("user_id", studentIds)
      .order("created_at", { ascending: false })
      .limit(50);

    const scoreMap = new Map<string, any[]>();
    (scores || []).forEach((s: any) => {
      if (!scoreMap.has(s.user_id)) scoreMap.set(s.user_id, []);
      scoreMap.get(s.user_id)!.push(s);
    });
    const statsMap = new Map<string, any>();
    (stats || []).forEach((s: any) => statsMap.set(s.user_id, s));
    const attemptMap = new Map<string, any[]>();
    (attempts || []).forEach((a: any) => {
      if (!attemptMap.has(a.user_id)) attemptMap.set(a.user_id, []);
      attemptMap.get(a.user_id)!.push(a);
    });

    students = (profiles || []).map((p: any) => ({
      ...p,
      scores: scoreMap.get(p.id) || [],
      stats: statsMap.get(p.id),
      recentAttempts: (attemptMap.get(p.id) || [])
        .slice(0, 5)
        .map((a: any) => ({
          ...a,
          score: a.total_count
            ? Math.round((a.correct_count / a.total_count) * 100)
            : 0,
        })),
    }));

    // Compute chart data: average score per skill across all students
    const skillTotals = new Map<string, { sum: number; count: number }>();
    (scores || []).forEach((s: any) => {
      const name = s.skills?.name || "Unknown";
      const existing = skillTotals.get(name) || { sum: 0, count: 0 };
      existing.sum += s.score;
      existing.count += 1;
      skillTotals.set(name, existing);
    });
    avgSkillData = Array.from(skillTotals.entries()).map(
      ([skill, { sum, count }]) => ({
        skill,
        avgScore: Math.round(sum / count),
      }),
    );

    // Student progress bar chart data
    studentProgressData = students.map((s) => ({
      name: s.full_name || s.id.slice(0, 8),
      xp: s.stats?.xp || 0,
      level: s.stats?.level || 1,
    }));
  }

  return (
    <AdminShell
      role={adminUser.admin_role}
      displayName={adminUser.display_name || user.email || "Admin"}
    >
      <div className="mx-auto max-w-6xl">
        <header className="page-header">
          <div>
            <h1 className="page-title">My learners</h1>
            <p className="page-description">
              {students.length > 0
                ? `${students.length} assigned students · your mentoring circle`
                : "No students assigned yet"}
            </p>
          </div>
          <Link href="/admin/mentor/reviews" className="secondary-link">
            Review shared practical work →
          </Link>
        </header>

        <MentorDashboardCharts
          avgSkillData={avgSkillData}
          studentProgressData={studentProgressData}
        />

        <section aria-labelledby="learner-list" className="mt-8">
          <h2 id="learner-list" className="section-title mb-3">
            Learner progress
          </h2>
          {students.length > 0 ? (
            <div className="panel divided">
              {students.map((s: any) => (
                <article key={s.id} className="p-5">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="avatar" aria-hidden="true">
                      {(s.full_name || "?")[0].toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-semibold text-ink">
                        {s.full_name}
                      </h3>
                      <p className="text-[13px] text-muted">
                        {s.custom_target_role || s.roles?.name || "No role"} ·{" "}
                        {s.course || s.education_level || "N/A"}
                      </p>
                    </div>
                    <dl className="flex items-center gap-5 text-sm">
                      <div>
                        <dt className="text-xs text-muted">Level</dt>
                        <dd className="font-semibold text-ink">
                          {s.stats?.level || 1}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted">Streak</dt>
                        <dd className="font-semibold text-ink">
                          {s.stats?.streak || 0} days
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {s.scores.length > 0 && (
                    <div className="mt-4 grid gap-x-8 gap-y-2 md:grid-cols-2">
                      {s.scores.map((sc: any) => (
                        <div
                          key={sc.skill_id}
                          className="flex items-center gap-3"
                        >
                          <div className="w-32 truncate text-[13px] text-muted">
                            {sc.skills?.name}
                          </div>
                          <Progress value={sc.score} className="h-2 flex-1" />
                          <div className="w-10 text-right text-[13px] font-medium">
                            {sc.score}%
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {s.recentAttempts.length > 0 && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted">Recent:</span>
                      {s.recentAttempts.map((a: any, i: number) => (
                        <Badge key={i} tone={a.score >= 60 ? "good" : "warn"}>
                          {a.score}%
                        </Badge>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <div className="panel">
              <div className="empty-state">
                <h3>No students assigned</h3>
                <p>No students assigned. Ask your admin to assign students to you.</p>
              </div>
            </div>
          )}
        </section>
      </div>
    </AdminShell>
  );
}
