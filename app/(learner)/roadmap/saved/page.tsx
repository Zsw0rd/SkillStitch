import Link from "next/link";
import { redirect } from "next/navigation";
import { SubscriptionUpgrade } from "@/components/SubscriptionUpgrade";
import { getProWorkspaceAccess } from "@/lib/proWorkspace";
import { getLearnerSession } from "@/lib/supabase/learner";
import { SavedRoadmaps } from "./ui";

export const metadata = { title: "Saved roadmaps · SkillStitch" };

export default async function SavedRoadmapsPage() {
  const { client, user } = await getLearnerSession();
  if (!user) redirect("/auth/login?next=%2Froadmap%2Fsaved");
  const { allowed, unavailable } = await getProWorkspaceAccess(client, user);
  if (!allowed) return (
    <div className="mx-auto max-w-3xl">
      <header className="page-header">
        <div>
          <h1 className="page-title">Saved career roadmaps</h1>
          <p className="page-description">Saved roadmaps are part of StitchUp.</p>
        </div>
      </header>
      <SubscriptionUpgrade description="Keep multiple career plans and switch between them from one workspace." unavailable={unavailable} />
    </div>
  );

  const [profile, roadmaps] = await Promise.all([
    client.from("profiles").select("target_role_id,custom_target_role,roles(name)").eq("id", user.id).maybeSingle(),
    client.from("saved_career_roadmaps").select("id,label,career_level,saved_at").eq("user_id", user.id).order("saved_at", { ascending: false }).order("id"),
  ]);
  if (profile.error || roadmaps.error) throw new Error("Could not load saved career roadmaps.");
  const relation = profile.data?.roles;
  const role = (Array.isArray(relation) ? relation[0] : relation) as { name: string } | null | undefined;
  const active = profile.data?.custom_target_role || role?.name || null;

  return (
    <div className="mx-auto max-w-3xl">
      <header className="page-header">
        <div>
          <h1 className="page-title">Saved career roadmaps</h1>
          <p className="page-description">Save your role, level and focus skills. Switching roadmaps keeps your assessment history and earned progress.</p>
        </div>
        <Link className="secondary-link shrink-0" href="/roadmap">Back to active roadmap</Link>
      </header>
      <SavedRoadmaps active={active} roadmaps={roadmaps.data || []} />
    </div>
  );
}
