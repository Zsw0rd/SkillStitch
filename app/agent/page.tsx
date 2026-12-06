import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { createClient } from "@/lib/supabase/server";
import { AgentControlCentre } from "./ui";

export const metadata = { title: "Sage agent · SkillStitch" };

export default async function AgentPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  const { data: profile } = await supabase.from("profiles").select("full_name,onboarded").eq("id", user.id).maybeSingle();
  if (!profile?.onboarded) redirect("/onboarding");
  return (
    <AppShell displayName={profile.full_name || user.email || "Learner"}>
      <AgentControlCentre />
    </AppShell>
  );
}
