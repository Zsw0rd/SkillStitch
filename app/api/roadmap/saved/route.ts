import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createAuthServerClient } from "@/lib/supabase/server";
import { sameOrigin } from "@/lib/demo/server";
import { readBoundedText } from "@/lib/requestBody";
import { requireProAccess } from "@/lib/subscriptionEntitlements";

const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("save"), label: z.string().trim().min(1).max(80) }),
  z.strictObject({ action: z.literal("activate"), id: z.uuid() }),
  z.strictObject({ action: z.literal("delete"), id: z.uuid() }),
]);

function respond(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  if (!sameOrigin(request) || request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return respond({ error: "Invalid request." }, 403);
  }
  const client = await createAuthServerClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user || user.is_anonymous) return respond({ error: "Sign in to manage saved roadmaps." }, 401);
  const mode = process.env.RAZORPAY_SUBSCRIPTIONS_MODE?.trim();
  if (process.env.SKILLSTITCH_SUBSCRIPTIONS_ENABLED !== "true" || (mode !== "test" && mode !== "live")) {
    return respond({ error: "Saved roadmaps are currently unavailable." }, 503);
  }
  const denied = await requireProAccess(client, user);
  if (denied) return denied;

  const input = command.safeParse(await readBoundedText(request, 8192).then(JSON.parse).catch(() => null));
  if (!input.success) return respond({ error: "Check the roadmap name or selection." }, 400);
  try {
    const { data, error } = await createAdminClient().rpc("vf_manage_saved_roadmap", {
      p_user_id: user.id,
      p_mode: mode,
      p_action: input.data.action,
      p_id: "id" in input.data ? input.data.id : null,
      p_label: "label" in input.data ? input.data.label : null,
    });
    if (error?.code === "42501") return respond({ error: "SkillStitch Pro is required to manage saved roadmaps." }, 403);
    if (error) throw error;
    if (!data) return respond({ error: input.data.action === "save" ? "Choose a career direction first." : "This saved roadmap is unavailable." }, 404);
    return respond({ success: true });
  } catch {
    return respond({ error: "Could not update your saved roadmaps. Please try again." }, 503);
  }
}
