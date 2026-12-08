import { redirect } from "next/navigation";
import { AppShellClient } from "@/components/AppShellClient";
import { getLearnerSession } from "@/lib/supabase/learner";

export default async function LearnerLayout({ children }: { children: React.ReactNode }) {
  const { client, user } = await getLearnerSession();
  if (!user) redirect("/auth/login");

  const { data: profile } = await client.from("profiles").select("full_name").eq("id", user.id).maybeSingle();
  return <AppShellClient displayName={profile?.full_name || user.email || "Learner"}>{children}</AppShellClient>;
}
