import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { workspaceHome } from "@/lib/auth/navigation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };

/** Tells public pages whether to show sign-in links or a link to the visitor's own workspace. */
export async function GET() {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user || user.is_anonymous) return NextResponse.json({ signedIn: false }, { headers });
    const { data } = await supabase.from("admin_users").select("admin_role").eq("id", user.id).maybeSingle();
    return NextResponse.json({ signedIn: true, href: workspaceHome(data?.admin_role) }, { headers });
  } catch {
    return NextResponse.json({ signedIn: false }, { headers });
  }
}
