import { Suspense } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getLearnerSession } from "@/lib/supabase/learner";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { SkillRow } from "@/components/SkillRow";
import { categoryFromScore } from "@/lib/gapLogic";
import { isoDate } from "@/lib/date";
import { learningFlags } from "@/lib/learningEngine/flags";
import { getLearningContext } from "@/lib/learningContext";
import { loadLearningProfile, type ProfileClient } from "@/lib/learningProfile";
import { ConfidenceBadge, type ConfidenceLevel } from "@/components/learning/ConfidenceBadge";
import { loadCareerRequirements } from "@/lib/careerRequirements";
import { rankLearningSkills, weeklyLearningRoute } from "@/lib/learningPlan";
import { WeeklyRoute } from "@/components/WeeklyRoute";
import { roadmapProgress } from "@/lib/roadmapProgress";
import { StitchArt } from "@/components/art/StitchArt";
import {
  ArrowUpRight,
  ClipboardCheck,
  Flame,
  Route,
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
    <div className="mx-auto max-w-6xl">
      <header className="relative mb-8 overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="relative z-10 max-w-xl px-6 py-8 sm:px-10 sm:py-10">
          <p className="eyebrow">Your overview</p>
          <h1 className="page-title mt-1">Keep growing, {firstName}.</h1>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Badge tone="good">{roleName}</Badge>
            <Badge>{isStudent ? "Student" : "Professional"}</Badge>
          </div>
        </div>
        <div className="pointer-events-none absolute inset-y-0 right-0 hidden w-[44%] md:block" aria-hidden="true">
          <StitchArt variant="band" interactive={false} className="h-full w-full opacity-90" />
        </div>
      </header>
      <Suspense fallback={
        <div className="space-y-6" role="status">
          <div className="skeleton h-48 w-full rounded-2xl" />
          <div className="grid grid-cols-3 gap-6"><div className="skeleton h-16" /><div className="skeleton h-16" /><div className="skeleton h-16" /></div>
          <div className="skeleton h-64 w-full rounded-2xl" />
          <span className="sr-only">Loading your learning activity…</span>
        </div>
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

  // Evidence confidence is shown only when mastery is fully enabled; shadow mode never reaches learners.
  const confidenceBySkill = new Map<string, ConfidenceLevel>();
  if (learningFlags().mastery === "on") {
    try {
      const context = await getLearningContext(supabase as Parameters<typeof getLearningContext>[0], userId);
      const profileResult = await loadLearningProfile(supabase as unknown as ProfileClient, userId, context);
      if (profileResult.available) for (const s of profileResult.skills) confidenceBySkill.set(s.skillId, s.knowledge.confidence);
    } catch { /* confidence is optional; render as before */ }
  }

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
    <div className="space-y-10">
        {partialLoad && <p className="callout" data-tone="danger" role="alert">Some progress could not be loaded. <Link href="/dashboard" className="underline">Reload your overview</Link> before relying on these suggestions.</p>}
        {!partialLoad && <WeeklyRoute actions={weeklyLearningRoute(planSkills, todayDone)} />}

        <section aria-labelledby="momentum-title">
          <h2 id="momentum-title" className="sr-only">Your momentum</h2>
          <div className="grid gap-x-10 gap-y-6 sm:grid-cols-[auto_auto_auto_1fr] sm:items-end">
            <div className="stat">
              <span className="stat-value">{level}</span>
              <span className="stat-label">Activity level</span>
            </div>
            <div className="stat">
              <span className="stat-value">{xp.toLocaleString()}</span>
              <span className="stat-label flex items-center gap-1.5"><Zap size={13} aria-hidden="true" />Total XP</span>
            </div>
            <div className="stat">
              <span className="stat-value">{streak}</span>
              <span className="stat-label flex items-center gap-1.5"><Flame size={13} aria-hidden="true" />Current streak ({streak === 1 ? "day" : "days"})</span>
            </div>
            <div className="min-w-0 sm:pb-1">
              <Progress value={progress} />
              <p className="mt-2 text-[13px] text-muted">
                {Math.max(0, intoLevel)} / 500 XP toward level {level + 1}. XP tracks participation, not job readiness.
              </p>
            </div>
          </div>
        </section>

        {(skills.length > 0 || roadmapItems.length > 0) && (
          <div className={`grid gap-x-12 gap-y-10 ${skills.length && roadmapItems.length ? "lg:grid-cols-2" : ""}`}>
            {skills.length > 0 && (
              <section aria-labelledby="skills-title">
                <div className="flex items-center justify-between gap-3 border-b border-line pb-3">
                  <h2 id="skills-title" className="section-title flex items-center gap-2">
                    <Target size={17} className="text-moss" aria-hidden="true" /> Skills to work on
                  </h2>
                  <Link href="/progress" className="section-link">
                    All skills <ArrowUpRight size={13} aria-hidden="true" />
                  </Link>
                </div>
                <div className="divided">
                  {skills.map((s: any) => (
                    <div key={s.skill_id}>
                      <SkillRow
                        name={s.skills?.name || "Skill"}
                        score={Number(s.score ?? 0)}
                        category={categoryFromScore(Number(s.score ?? 0))}
                      />
                      {confidenceBySkill.has(s.skill_id) && <div className="-mt-1.5 pb-3"><ConfidenceBadge confidence={confidenceBySkill.get(s.skill_id)!} /></div>}
                    </div>
                  ))}
                </div>
              </section>
            )}
            {roadmapItems.length > 0 && (
              <section aria-labelledby="roadmap-title">
                <div className="flex items-center justify-between gap-3 border-b border-line pb-3">
                  <h2 id="roadmap-title" className="section-title flex items-center gap-2">
                    <Route size={17} className="text-moss" aria-hidden="true" />
                    Roadmap priorities
                  </h2>
                  <Link href="/roadmap" className="section-link">
                    Open roadmap <ArrowUpRight size={13} aria-hidden="true" />
                  </Link>
                </div>
                <div className="divided">
                  {roadmapItems.map((item: any) => (
                    <Link
                      href={`/roadmap?skill=${encodeURIComponent(item.skill_id)}#learning-map`}
                      key={item.skill_id}
                      className="group flex min-h-11 items-center gap-4 py-3.5"
                    >
                      <div className="flex-1">
                        <div className="flex justify-between text-sm font-semibold">
                          <span className="group-hover:text-forest">
                            {item.skills?.name || "Skill"}
                          </span>
                          <span className="font-normal text-muted tabular-nums">
                            {item.progress || 0}%
                          </span>
                        </div>
                        <div className="mt-2.5">
                          <Progress value={item.progress || 0} />
                        </div>
                      </div>
                      <ArrowUpRight size={14} className="text-muted" aria-hidden="true" />
                    </Link>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        <section aria-labelledby="recent-title">
          <div className="border-b border-line pb-3">
            <h2 id="recent-title" className="section-title">Recent daily assessments</h2>
          </div>
          {recentAttempts.length ? (
            <div className="divided">
              {recentAttempts.map((a: any, i: number) => (
                <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3.5">
                  <ClipboardCheck size={16} className="text-moss" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">Daily assessment</p>
                    <p className="mt-0.5 text-[13px] text-muted">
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
                  <span className="w-16 text-right text-[13px] font-semibold text-forest">
                    +{a.xp_earned} XP
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-5 text-sm text-muted">
              Your activity will appear here after your first assessment.
            </p>
          )}
        </section>
    </div>
  );
}
