"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/browser";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/components/toast/bus";
import { Copy, LogOut, Save } from "lucide-react";
import { useRouter } from "next/navigation";

interface Props {
  userId: string;
  email: string;
  displayName: string;
  role: string;
}

export function AdminProfileEditor({
  userId,
  email,
  displayName: initName,
  role,
}: Props) {
  const supabase = createClient();
  const router = useRouter();
  const [displayName, setDisplayName] = useState(initName);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    const { error } = await supabase
      .from("admin_users")
      .update({ display_name: displayName.trim() || "Staff" })
      .eq("id", userId);
    setSaving(false);
    if (error) return toast("Error", error.message);
    toast("Saved", "Profile updated");
  }

  function copyUUID() {
    navigator.clipboard.writeText(userId);
    toast("Copied", "UUID copied to clipboard");
  }

  async function logout() {
    await supabase.auth.signOut();
    router.push("/");
  }

  return (
    <div className="mx-auto max-w-2xl">
      <header className="page-header">
        <div>
          <h1 className="page-title">Your staff profile</h1>
          <p className="page-description">
            Your details as they appear to learners and other staff.
          </p>
        </div>
      </header>

      <section className="panel divided">
        <div className="flex items-center gap-4 p-5 sm:p-6">
          <span
            className="avatar !h-14 !w-14 !text-xl"
            aria-hidden="true"
          >
            {(displayName || "?")[0].toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-semibold text-ink">
              {displayName || "Staff"}
            </h2>
            <p className="truncate text-sm text-muted">{email}</p>
          </div>
          <Badge tone="neutral" className="capitalize">
            {role.replace("_", " ")}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-5 py-4 sm:px-6">
          <span className="text-[13px] text-muted">Account ID</span>
          <code className="break-all rounded-lg bg-paper-soft px-2 py-1 font-mono text-xs text-ink">
            {userId}
          </code>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={copyUUID}
            title="Copy UUID"
            aria-label="Copy account ID"
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" /> Copy
          </Button>
        </div>
        <div className="space-y-4 p-5 sm:p-6">
          <h2 className="section-title">Edit details</h2>
          <div className="field">
            <Label htmlFor="field-display-name">Display Name</Label>
            <Input
              id="field-display-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Full Name"
            />
          </div>
          <Button onClick={save} disabled={saving} className="gap-2">
            <Save className="h-4 w-4" aria-hidden="true" />
            {saving ? "Saving..." : "Save Changes"}
          </Button>
        </div>
        <div className="p-5 sm:p-6">
          <Button variant="secondary" onClick={logout} className="gap-2">
            <LogOut className="h-4 w-4" aria-hidden="true" /> Logout
          </Button>
        </div>
      </section>
    </div>
  );
}
