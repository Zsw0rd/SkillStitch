import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AdminShell } from "@/components/AdminShell";
import { Badge } from "@/components/ui/badge";
import { AdminDashboardCharts } from "./charts";

export default async function AdminDashboardPage() {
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
  if (adminUser.admin_role === "mentor") redirect("/admin/mentor");

  // Stats
  const [usersRes, statsRes, attemptsRes, flaggedRes, mentorsRes] =
    await Promise.all([
      supabase.from("profiles").select("id", { count: "exact", head: true }),
      supabase.from("user_stats").select("xp, level, streak"),
      supabase
        .from("daily_attempts")
        .select("id", { count: "exact", head: true }),
      supabase
        .from("chat_messages")
        .select("id", { count: "exact", head: true })
        .eq("flagged", true),
      supabase
        .from("admin_users")
        .select("id", { count: "exact", head: true }),
    ]);

  const totalUsers = usersRes.count || 0;
  const totalAttempts = attemptsRes.count || 0;
  const flaggedCount = flaggedRes.count || 0;
  const mentorCount = mentorsRes.count || 0;

  const allStats = statsRes.data || [];
  const avgXp =
    allStats.length > 0
      ? Math.round(
          allStats.reduce((s, r: any) => s + (r.xp || 0), 0) / allStats.length,
        )
      : 0;
  const avgLevel =
    allStats.length > 0
      ? (
          allStats.reduce((s, r: any) => s + (r.level || 1), 0) /
          allStats.length
        ).toFixed(1)
      : "0";

  // User registration over time (profiles created_at)
  const { data: profileDates } = await supabase
    .from("profiles")
    .select("created_at")
    .order("created_at", { ascending: true });

  // Aggregate by day for chart
  const dateMap = new Map<string, number>();
  (profileDates || []).forEach((p: any) => {
    const d = new Date(p.created_at).toISOString().split("T")[0];
    dateMap.set(d, (dateMap.get(d) || 0) + 1);
  });
  let cumulative = 0;
  const userGrowthData = Array.from(dateMap.entries()).map(([date, count]) => {
    cumulative += count;
    return { date: date.slice(5), users: cumulative, newUsers: count };
  });

  // Level distribution
  const levelBuckets = [0, 0, 0, 0, 0]; // 1-5, 6-10, 11-15, 16-20, 21+
  const levelLabels = ["1-5", "6-10", "11-15", "16-20", "21+"];
  allStats.forEach((s: any) => {
    const lv = s.level || 1;
    if (lv <= 5) levelBuckets[0]++;
    else if (lv <= 10) levelBuckets[1]++;
    else if (lv <= 15) levelBuckets[2]++;
    else if (lv <= 20) levelBuckets[3]++;
    else levelBuckets[4]++;
  });
  const levelDistribution = levelLabels.map((label, i) => ({
    level: label,
    count: levelBuckets[i],
  }));

  return (
    <AdminShell
      role={adminUser.admin_role}
      displayName={adminUser.display_name || user.email || "Admin"}
    >
      <div className="mx-auto max-w-6xl">
        <header className="page-header">
          <div>
            <h1 className="page-title">Platform overview</h1>
            <p className="page-description">
              Welcome back, {adminUser.display_name || user.email}. Learner
              activity, mentoring staff and moderation at a glance.
            </p>
          </div>
          <Badge
            className="shrink-0 self-start capitalize sm:self-end"
            tone={adminUser.admin_role === "super_admin" ? "good" : "neutral"}
          >
            {adminUser.admin_role.replace("_", " ")}
          </Badge>
        </header>

        <section
          aria-label="Key figures"
          className="panel grid grid-cols-2 divide-line sm:grid-cols-3 lg:grid-cols-6 lg:divide-x"
        >
          <Stat label="Registered learners" value={totalUsers} />
          <Stat label="Daily assessments" value={totalAttempts} />
          <Stat label="Average experience" value={avgXp} />
          <Stat label="Average level" value={avgLevel} />
          <Stat label="Mentoring staff" value={mentorCount} />
          <Stat
            label="Flagged messages"
            value={flaggedCount}
            tone={flaggedCount > 0 ? "bad" : "neutral"}
            note={flaggedCount > 0 ? "Needs review" : "None open"}
          />
        </section>

        <AdminDashboardCharts
          userGrowthData={userGrowthData}
          levelDistribution={levelDistribution}
        />
      </div>
    </AdminShell>
  );
}

function Stat({
  label,
  value,
  tone = "neutral",
  note,
}: {
  label: string;
  value: string | number;
  tone?: "neutral" | "bad";
  note?: string;
}) {
  return (
    <div className="stat p-4 sm:p-5">
      <span className="stat-label">{label}</span>
      <span
        className={`stat-value !text-3xl ${tone === "bad" ? "!text-rust" : ""}`}
      >
        {value}
      </span>
      {note ? <span className="text-xs text-muted">{note}</span> : null}
    </div>
  );
}
