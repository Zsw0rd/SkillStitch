import { redirect } from "next/navigation";
import { getLearnerSession } from "@/lib/supabase/learner";
import { DailyTestClient } from "./ui";
import { loadCareerRequirements } from "@/lib/careerRequirements";
import { hasKnowledgeCoverage } from "@/lib/careerCatalog";
import { learningFlags } from "@/lib/learningEngine/flags";
import { isoDate } from "@/lib/date";
import { assessmentContextKey } from "@/lib/assessmentContext";

export default async function DailyTestPage() {
  const { client: supabase, user } = await getLearnerSession();
  if (!user) redirect("/auth/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile?.onboarded) redirect("/onboarding");

  const today = isoDate(new Date());
  const [requirements, { data: existing }] = await Promise.all([
    loadCareerRequirements(supabase, profile),
    supabase.from("daily_attempts").select("*")
      .eq("user_id", user.id).eq("attempt_date", today).maybeSingle(),
  ]);
  const covered = requirements.filter(row => hasKnowledgeCoverage(row.skills.name)).length;

  return (
    <div className="max-w-4xl mx-auto">
      <DailyTestClient ownerId={user.id} contextKey={assessmentContextKey(profile)} existingAttempt={existing} coverage={{covered, total: requirements.length}} reportsEnabled={learningFlags().reports} />
    </div>
  );
}
