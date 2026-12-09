import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AdminShell } from "@/components/AdminShell";
import { Badge } from "@/components/ui/badge";

export default async function AdminFlaggedPage() {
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

  // Fetch flagged messages with conversation and sender info
  const { data: flagged } = await supabase
    .from("chat_messages")
    .select(
      "id, content, flag_reason, sender_role, created_at, conversation_id, chat_conversations(user_id, profiles!chat_conversations_user_id_fkey(full_name, email))",
    )
    .eq("flagged", true)
    .order("created_at", { ascending: false })
    .limit(50);

  return (
    <AdminShell
      role={adminUser.admin_role}
      displayName={adminUser.display_name || user.email || "Admin"}
    >
      <div className="mx-auto max-w-5xl">
        <header className="page-header">
          <div>
            <h1 className="page-title">Flagged conversations</h1>
            <p className="page-description">
              Messages held for review by AI moderation. Showing the most
              recent 50.
            </p>
          </div>
          <Badge tone={(flagged || []).length > 0 ? "warn" : "good"}>
            {(flagged || []).length} flagged
          </Badge>
        </header>

        {(flagged || []).length > 0 ? (
          <div className="panel overflow-x-auto">
            <table className="data-table min-w-[720px]">
              <thead>
                <tr>
                  <th scope="col">Learner</th>
                  <th scope="col">Sender</th>
                  <th scope="col">Message</th>
                  <th scope="col">Reason</th>
                  <th scope="col">Flagged</th>
                </tr>
              </thead>
              <tbody>
                {(flagged || []).map((m: any) => {
                  const conv = m.chat_conversations;
                  const userName =
                    conv?.profiles?.full_name ||
                    conv?.profiles?.email ||
                    "Unknown user";
                  return (
                    <tr key={m.id} className="align-top">
                      <td className="font-semibold text-ink">{userName}</td>
                      <td>
                        <Badge tone="warn">{m.sender_role}</Badge>
                      </td>
                      <td className="max-w-md whitespace-pre-wrap break-words leading-6 text-muted">
                        {m.content}
                      </td>
                      <td>
                        {m.flag_reason ? (
                          <span className="text-rust">
                            <span className="sr-only">Reason: </span>
                            {m.flag_reason}
                          </span>
                        ) : (
                          <span className="text-muted">No reason recorded</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-muted">
                        {new Date(m.created_at).toLocaleString()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="panel">
            <div className="empty-state">
              <h3>All clear</h3>
              <p>No messages need review right now.</p>
            </div>
          </div>
        )}
      </div>
    </AdminShell>
  );
}
