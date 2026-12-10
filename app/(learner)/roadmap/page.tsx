import { redirect } from "next/navigation";
import { getLearnerSession } from "@/lib/supabase/learner";
import { RoadmapClient } from "./ui";
import { learningFlags } from "@/lib/learningEngine/flags";
import { assessmentContextKey } from "@/lib/assessmentContext";
import { adaptiveEnabled, isDemoClient } from "@/lib/adaptiveSession";

export default async function RoadmapPage({ searchParams }: { searchParams: Promise<{ skill?: string }> }) {
  const requested = await searchParams;
  const { client: supabase, user } = await getLearnerSession();
  if (!user) redirect("/auth/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile?.onboarded) redirect("/onboarding");

  const roleId = profile.target_role_id;
  const { data: role } = roleId ? await supabase.from("roles").select("*").eq("id", roleId).maybeSingle() : { data: null };

  return (
    <div className="atlas-roadmap-page">
      <RoadmapClient ownerId={user.id} contextKey={assessmentContextKey(profile)} role={role ? {...role, trackName: role.name, name: profile.custom_target_role || role.name} : null} preferences={profile} initialSkillId={typeof requested.skill === "string" ? requested.skill : undefined} masteryOn={learningFlags().mastery === "on"} adaptiveChecks={adaptiveEnabled() && !isDemoClient(supabase)} initialViewMode={profile.roadmap_view_mode || "tree"} />
    </div>
  );
}
