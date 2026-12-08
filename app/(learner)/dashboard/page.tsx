import { Suspense } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getLearnerSession } from "@/lib/supabase/learner";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { SkillRow } from "@/components/SkillRow";
import { categoryFromScore } from "@/lib/gapLogic";
import { isoDate } from "@/lib/date";
import { loadCareerRequirements } from "@/lib/careerRequirements";
import { rankLearningSkills, weeklyLearningRoute } from "@/lib/learningPlan";
import { WeeklyRoute } from "@/components/WeeklyRoute";
import { roadmapProgress } from "@/lib/roadmapProgress";
import {
  ArrowUpRight,
  ClipboardCheck,
  Flame,
  LoaderCircle,
  Route,
  Sprout,
  Target,
  Zap,
} from "lucide-react";

export default async function DashboardPage() {
  const { client: supabase, user } = await getLearnerSession();
  if (!user) redirect("/auth/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name, onboarded, target_role_id, custom_target_role, user_type, career_level, career_focus_skill_ids, roles(name)")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile?.onboarded) redirect("/onboarding");

  const roleName = profile.custom_target_role ||
    (profile as { roles?: { name?: string } | null }).roles?.name ||
    "Choose a target role";
  const isStudent = profile.user_type === "student" || !profile.user_type;
  const firstName = (profile.full_name || "there").split(" ")[0];

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <h1 className="page-title">Keep growing, {firstName}.</h1>
        <div className="flex items-center gap-2 pb-1">
          <Badge tone="good">{roleName}</Badge>
          <Badge>{isStudent ? "Student" : "Professional"}</Badge>
        </div>
      </div>
      <Suspense fallback={
        <p className="panel mt-7 flex items-center gap-2 p-5 text-sm text-muted" role="status">
          <LoaderCircle size={16} className="motion-safe:animate-spin" aria-hidden="true" />
          Loading your learning activity…
        </p>
      }>
        <DashboardOverview supabase={supabase} userId={user.id} profile={profile} />
      </Suspense>
    </div>
  );
}

async function DashboardOverview({ supabase, userId, profile }: {
  supabase: Awaited<ReturnType<typeof getLearnerSession>>["client"];
  userId: string;
  profile: Parameters<typeof loadCareerRequirements>[1];
}) {
  const [statsRes, skillsRes, attemptsRes, roadmapRes, requirements, dependencyRes, coursesRes] = await Promise.all([
    supabase
      .from("user_stats")
      .select("xp, level, streak")
      .eq("user_id", userId)
      .maybeSingle(),
    supabase
      .from("user_skill_scores")
      .select("skill_id, score, skills(name)")
      .eq("user_id", userId)
      .order("score", { ascending: true }),
    supabase
      .from("daily_attempts")
      .select(
        "attempt_date, correct_count, total_count, xp_earned, completed_at",
      )
      .eq("user_id", userId)
      .order("attempt_date", { ascending: false })
      .limit(5),
    supabase
      .from("user_roadmap")
      .select("skill_id, skills(name)")
      .eq("user_id", userId)
      .eq(
        "role_id",
        profile.target_role_id || "00000000-0000-0000-0000-000000000000",
      )
      .order("priority", { ascending: false })
      .limit(100),
    loadCareerRequirements(supabase, profile),
    supabase.from("skill_dependencies").select("prerequisite_skill_id,dependent_skill_id"),
    supabase.from("roadmap_courses").select("skill_id,completed,url").eq("user_id", userId),
  ]);

  const stats = statsRes.data;
  const recentAttempts = attemptsRes.data || [];
  const activeSkills = new Set(requirements.map(row => row.skill_id));
  const skills = (skillsRes.data || []).filter(row => activeSkills.has(row.skill_id)).slice(0, 6);
  const scoreMap = new Map((skillsRes.data || []).map(row => [row.skill_id, Number(row.score)]));
  const planSkills = rankLearningSkills(requirements.map(row => ({id: row.skill_id, name: row.skills?.name || "Skill", target: row.target, importance: Number(row.weight ?? .8), score: scoreMap.get(row.skill_id) ?? null})), dependencyRes.data || []);
  const partialLoad = statsRes.error || skillsRes.error || attemptsRes.error || roadmapRes.error || dependencyRes.error || coursesRes.error;
  // A scope change can alter the resource fraction without a new assessment.
  // Project current values for display; do not rewrite stored progress on a read.
  const roadmapItems = skillsRes.error || coursesRes.error ? [] : (roadmapRes.data || [])
    .filter(row => activeSkills.has(row.skill_id)).slice(0, 5)
    .map(row => ({...row, progress: roadmapProgress(scoreMap.get(row.skill_id) ?? 0,
      (coursesRes.data || []).filter(course => course.skill_id === row.skill_id))}));

  const xp = stats?.xp ?? 0;
  const level = stats?.level ?? 1;
  const streak = stats?.streak ?? 0;
  const levelBase = (level - 1) * 500;
  const intoLevel = xp - levelBase;
  const progress = Math.max(0, Math.min(100, (intoLevel / 500) * 100));

  const todayDone = recentAttempts.some(
    (a: any) => a.attempt_date === isoDate(new Date()) && a.completed_at,
  );
  return (
    <>
        {partialLoad && <p className="mt-5 rounded-xl border border-rust/30 bg-paper p-4 text-sm" role="alert">Some progress could not be loaded. <Link href="/dashboard" className="underline">Reload your overview</Link> before relying on these suggestions.</p>}
        {!partialLoad && <WeeklyRoute actions={weeklyLearningRoute(planSkills, todayDone)} />}
        <div className="mt-7 grid lg:grid-cols-[1fr_1.6fr] gap-5">
          <section className="panel p-6 flex flex-col">
            <div className="flex items-center justify-between">
              <p className="eyebrow">Your momentum</p>
              <Sprout size={18} strokeWidth={1.5} className="text-forest" />
            </div>
            <div className="mt-6 flex items-end gap-3">
              <span className="text-5xl font-semibold tracking-[-.06em]">
                {level}
              </span>
              <div className="pb-1">
                <span className="block text-xs font-semibold">
                  Activity level
                </span>
                <span className="text-[10px] text-muted">
                  XP tracks participation, not job readiness.
                </span>
              </div>
            </div>
            <div className="mt-5">
              <Progress value={progress} />
              <p className="mt-2 text-[10px] text-muted">
                {Math.max(0, intoLevel)} / 500 XP toward level {level + 1}
              </p>
            </div>
            <div className="mt-6 grid grid-cols-2 border-t border-line pt-4">
              <div>
                <span className="flex items-center gap-1.5 text-muted text-[10px]">
                  <Zap size={12} />
                  Total experience
                </span>
                <span className="mt-1 block text-xl font-semibold">
                  {xp.toLocaleString()}{" "}
                  <span className="text-[10px] text-muted font-normal">XP</span>
                </span>
              </div>
              <div className="border-l border-line pl-5">
                <span className="flex items-center gap-1.5 text-muted text-[10px]">
                  <Flame size={12} className="text-rust" />
                  Current streak
                </span>
                <span className="mt-1 block text-xl font-semibold">
                  {streak}{" "}
                  <span className="text-[10px] text-muted font-normal">
                    {streak === 1 ? "day" : "days"}
                  </span>
                </span>
              </div>
            </div>
          </section>
          <section className="panel p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Recent daily assessments</h2>
            </div>
            {recentAttempts.length ? (
              <div className="mt-4 divide-y divide-line">
                {recentAttempts.map((a: any, i: number) => (
                  <div key={i} className="flex items-center gap-3 py-3">
                    <span className="h-8 w-8 rounded-lg bg-forest/10 text-forest grid place-items-center">
                      <ClipboardCheck size={14} />
                    </span>
                    <div className="flex-1">
                      <p className="text-xs font-semibold">Daily assessment</p>
                      <p className="text-[10px] text-muted mt-1">
                        {a.attempt_date} · {a.correct_count}/{a.total_count}{" "}
                        correct
                      </p>
                    </div>
                    <Badge
                      tone={
                        a.total_count && a.correct_count / a.total_count >= 0.7
                          ? "good"
                          : "neutral"
                      }
                    >
                      {a.total_count
                        ? Math.round((a.correct_count / a.total_count) * 100)
                        : 0}
                      %
                    </Badge>
                    <span className="text-[11px] font-semibold text-forest w-16 text-right">
                      +{a.xp_earned} XP
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-5 text-xs text-muted leading-6">
                Your activity will appear here after your first assessment.
              </p>
            )}
          </section>
        </div>
        {(skills.length > 0 || roadmapItems.length > 0) && (
          <div className={`mt-7 grid gap-5 ${skills.length && roadmapItems.length ? "lg:grid-cols-2" : ""}`}>
            {skills.length > 0 && (
              <section className="panel p-6">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-semibold flex items-center gap-2">
                    <Target size={17} className="text-rust" /> Skills to work on
                  </h2>
                  <Link href="/progress" className="section-link">
                    All skills <ArrowUpRight size={13} />
                  </Link>
                </div>
                <div className="mt-5 space-y-3">
                  {skills.map((s: any) => (
                    <SkillRow
                      key={s.skill_id}
                      name={s.skills?.name || "Skill"}
                      score={Number(s.score ?? 0)}
                      category={categoryFromScore(Number(s.score ?? 0))}
                    />
                  ))}
                </div>
              </section>
            )}
            {roadmapItems.length > 0 && (
              <section className="panel p-6">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-semibold flex items-center gap-2">
                    <Route size={17} className="text-forest" />
                    Roadmap priorities
                  </h2>
                  <Link href="/roadmap" className="section-link">
                    Open roadmap <ArrowUpRight size={13} />
                  </Link>
                </div>
                <div className="mt-6">
                  {roadmapItems.map((item: any) => (
                    <Link
                      href={`/roadmap?skill=${encodeURIComponent(item.skill_id)}#learning-map`}
                      key={item.skill_id}
                      className="group flex items-start gap-4 py-4 border-b border-line last:border-0"
                    >
                      <div className="flex-1">
                        <div className="flex justify-between text-xs font-semibold">
                          <span className="group-hover:text-forest">
                            {item.skills?.name || "Skill"}
                          </span>
                          <span className="text-muted font-normal">
                            {item.progress || 0}%
                          </span>
                        </div>
                        <div className="mt-3">
                          <Progress value={item.progress || 0} />
                        </div>
                      </div>
                      <ArrowUpRight size={13} className="text-muted" />
                    </Link>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
    </>
  );
}
