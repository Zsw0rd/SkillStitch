import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { loadSkillPassport } from "@/lib/skillPassportServer";
import { requireProAccess } from "@/lib/subscriptionEntitlements";

const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request) {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to download your Skill Passport." }, { status: 401, headers: privateHeaders });
  }
  const denied = await requireProAccess(client, user);
  if (denied) {
    denied.headers.set("X-Content-Type-Options", privateHeaders["X-Content-Type-Options"]);
    return denied;
  }
  try {
    const includeWork = new URL(request.url).searchParams.get("work") === "include";
    const passport = await loadSkillPassport(client, user.id, { includeWork });
    return new NextResponse(JSON.stringify(passport, null, 2), {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="skillstitch-passport-${passport.generatedAt.slice(0, 10)}.json"`,
      },
    });
  } catch {
    return NextResponse.json({ error: "Could not prepare your Skill Passport. Please try again." }, { status: 503, headers: privateHeaders });
  }
}
