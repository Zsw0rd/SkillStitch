import { canMentor } from "@/lib/auth/staff";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AdminShell } from "@/components/AdminShell";
import { Badge } from "@/components/ui/badge";
import { MentorActions } from "./ui";

export default async function AdminMentorsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const { data: adminUser } = await supabase
    .from("admin_users")
    .select("admin_role, display_name")
    .eq("id", user.id)
    .maybeSingle();

  if (!adminUser) redirect("/dashboard");
  if (adminUser.admin_role === "mentor") redirect("/admin/mentor");

  // Fetch all admin users
  const { data: admins } = await supabase
    .from("admin_users")
    .select("id, admin_role, display_name, created_at")
    .order("created_at", { ascending: true });

  // Fetch mentor assignments with user names
  const { data: assignments } = await supabase
    .from("mentor_assignments")
    .select(
      "mentor_id, user_id, profiles!mentor_assignments_user_id_fkey(full_name, email)",
    );

  // Fetch all non-admin users for assignment dropdown
  const { data: allUsers } = await supabase
    .from("profiles")
    .select("id, full_name, email")
    .order("full_name");

  const assignMap = new Map<string, any[]>();
  (assignments || []).forEach((a: any) => {
    if (!assignMap.has(a.mentor_id)) assignMap.set(a.mentor_id, []);
    assignMap.get(a.mentor_id)!.push(a);
  });

  return (
    <AdminShell
      role={adminUser.admin_role}
      displayName={adminUser.display_name || user.email || "Admin"}
    >
      <div className="mx-auto max-w-6xl">
        <header className="page-header">
          <div>
            <h1 className="page-title">Staff and mentors</h1>
            <p className="page-description">
              Manage your staff and connect learners with the right mentors.
            </p>
          </div>
          <p className="text-[13px] text-muted">
            {(admins || []).length} staff member
            {(admins || []).length === 1 ? "" : "s"}
          </p>
        </header>

        <section aria-labelledby="staff-roster" className="panel overflow-hidden">
          <h2 id="staff-roster" className="sr-only">
            Staff roster
          </h2>
          {(admins || []).length > 0 ? (
            <div className="overflow-x-auto">
              <table className="data-table min-w-[640px]">
                <thead>
                  <tr>
                    <th scope="col">Staff member</th>
                    <th scope="col">Role</th>
                    <th scope="col">Assigned students</th>
                  </tr>
                </thead>
                <tbody>
                  {(admins || []).map((a: any) => {
                    const assigned = assignMap.get(a.id) || [];
                    return (
                      <tr key={a.id} className="align-top">
                        <td>
                          <div className="flex items-center gap-3">
                            <span className="avatar" aria-hidden="true">
                              {(a.display_name || "?")[0].toUpperCase()}
                            </span>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-ink">
                                {a.display_name || "Unnamed"}
                              </p>
                              <p className="text-xs text-muted">
                                ID: {a.id.slice(0, 8)}…
                              </p>
                            </div>
                          </div>
                        </td>
                        <td>
                          <Badge
                            tone={
                              a.admin_role === "super_admin"
                                ? "good"
                                : a.admin_role === "admin"
                                  ? "neutral"
                                  : "warn"
                            }
                          >
                            {a.admin_role.replace("_", " ")}
                            {a.admin_role !== "mentor" ? " + mentor" : ""}
                          </Badge>
                        </td>
                        <td>
                          {canMentor(a.admin_role) ? (
                            <>
                              <p className="mb-1.5 text-xs text-muted">
                                Assigned students ({assigned.length}):
                              </p>
                              {assigned.length > 0 ? (
                                <div className="flex flex-wrap gap-1.5">
                                  {assigned.map((s: any) => (
                                    <span
                                      key={s.user_id}
                                      className="rounded-lg border border-line bg-paper px-2 py-1 text-xs text-ink"
                                    >
                                      {s.profiles?.full_name ||
                                        s.profiles?.email ||
                                        s.user_id.slice(0, 8)}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-xs text-muted">
                                  No students assigned
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-xs text-muted">
                              Not a mentor
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty-state">
              <h3>No staff yet</h3>
              <p>
                No admin users found. Run the admin seed SQL to create a super
                admin.
              </p>
            </div>
          )}
        </section>

        <MentorActions
          allUsers={allUsers || []}
          staff={admins || []}
          canManageStaff={adminUser.admin_role === "super_admin"}
        />
      </div>
    </AdminShell>
  );
}
