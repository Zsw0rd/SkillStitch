import { redirect } from "next/navigation";
import { getLearnerSession } from "@/lib/supabase/learner";
import { AgentControlCentre } from "./ui";

export const metadata = { title: "Sage agent · SkillStitch" };

export default async function AgentPage() {
  const { client: supabase, user } = await getLearnerSession();
  if (!user) redirect("/auth/login");
  const { data: profile } = await supabase.from("profiles").select("onboarded").eq("id", user.id).maybeSingle();
  if (!profile?.onboarded) redirect("/onboarding");
  return <AgentControlCentre />;
}
