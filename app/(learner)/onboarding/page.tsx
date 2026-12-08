import { redirect } from "next/navigation";
import { getLearnerSession } from "@/lib/supabase/learner";
import { OnboardingForm } from "./ui";

export default async function OnboardingPage() {
  const { client: supabase, user } = await getLearnerSession();
  if (!user) redirect("/auth/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (profile?.onboarded) redirect("/dashboard");

  const [{ data: roles }, { data: skills }] = await Promise.all([
    supabase.from("roles").select("id,name,description").order("name"),
    supabase.from("skills").select("id,name").order("name"),
  ]);

  return (
    <div className="max-w-3xl mx-auto">
      <OnboardingForm roles={roles || []} skills={skills || []} />
    </div>
  );
}
