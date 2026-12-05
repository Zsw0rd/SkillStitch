import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { SubscriptionUpgrade } from "@/components/SubscriptionUpgrade";
import { loadProWorkspace } from "@/lib/proWorkspace";
import { SavedRoadmaps } from "./ui";

export const metadata = { title: "Saved roadmaps · SkillStitch" };

export default async function SavedRoadmapsPage() {
  const { client, user, displayName, allowed, unavailable } = await loadProWorkspace("/roadmap/saved");
  if (!allowed) return <AppShell displayName={displayName}><SubscriptionUpgrade feature="Saved career roadmaps" description="Keep multiple career plans and switch between them from one workspace." unavailable={unavailable} /></AppShell>;

  const [profile, roadmaps] = await Promise.all([
    client.from("profiles").select("target_role_id,custom_target_role,roles(name)").eq("id", user.id).maybeSingle(),
    client.from("saved_career_roadmaps").select("id,label,career_level,saved_at").eq("user_id", user.id).order("saved_at", { ascending: false }).order("id"),
  ]);
  if (profile.error || roadmaps.error) throw new Error("Could not load saved career roadmaps.");
  const relation = profile.data?.roles;
  const role = (Array.isArray(relation) ? relation[0] : relation) as { name: string } | null | undefined;
  const active = profile.data?.custom_target_role || role?.name || null;

  return <AppShell displayName={displayName}>
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <Link className="secondary-link mb-3" href="/roadmap">Back to active roadmap</Link>
        <h1 className="page-title">Saved career roadmaps</h1>
        <p className="mt-3 text-sm text-muted">Save your role, level and focus skills. Switching roadmaps keeps your assessment history and earned progress.</p>
      </header>
      <SavedRoadmaps active={active} roadmaps={roadmaps.data || []} />
    </div>
  </AppShell>;
}
