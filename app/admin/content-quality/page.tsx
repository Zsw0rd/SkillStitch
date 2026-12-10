import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AdminShell } from "@/components/AdminShell";
import coverage from "@/lib/generated/content-coverage.json";
import { ContentQualityView } from "./ui";

export default async function AdminContentQualityPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");
  const { data: adminUser } = await supabase.from("admin_users").select("admin_role, display_name").eq("id", user.id).maybeSingle();
  if (!adminUser) redirect("/dashboard");
  if (adminUser.admin_role === "mentor") redirect("/admin/mentor");

  return (
    <AdminShell role={adminUser.admin_role} displayName={adminUser.display_name || user.email || "Admin"}>
      <div className="mx-auto max-w-6xl">
        <header className="page-header">
          <div>
            <h1 className="page-title">Content quality</h1>
            <p className="page-description">Question bank coverage, learner-behaviour flags and open learner reports. Flags are prompts for human review; answer keys are never changed automatically.</p>
          </div>
        </header>
        <ContentQualityView coverage={coverage as never} />
      </div>
    </AdminShell>
  );
}
