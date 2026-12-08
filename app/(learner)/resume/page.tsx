import { redirect } from "next/navigation";
import { getLearnerSession } from "@/lib/supabase/learner";
import { ResumeUI } from "./ui";
export default async function ResumePage() {
  const { client: supabase, user } = await getLearnerSession();
  if (!user) redirect("/auth/login");
  const [{ data: profile }, { data: roles }] = await Promise.all([supabase.from("profiles").select("full_name, current_skills_text, target_role_id").eq("id", user.id).maybeSingle(), supabase.from("roles").select("id,name").order("name")]);
  return <ResumeUI profile={profile} roles={roles || []} />;
}
