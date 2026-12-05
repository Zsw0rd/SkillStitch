import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiTelemetry } from "@/lib/apiOperations";
import { verifyPracticalRunReceipt } from "@/lib/practicalRunReceipt";
import { savePracticalRun } from "@/lib/practicalRunServer";
import { readBoundedText, RequestBodyError } from "@/lib/requestBody";
import { createClient } from "@/lib/supabase/server";
import { requireProAccess } from "@/lib/subscriptionEntitlements";

const input = z.object({ receipt: z.string().max(2000) }).strict();

export const POST = withApiTelemetry("save_practical_result", async request => {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to save your result." }, { status: 401 });
  const denied = await requireProAccess(client, user);
  if (denied) return denied;
  let body: unknown;
  try {
    body = JSON.parse(await readBoundedText(request, 2100));
  } catch (error) {
    return NextResponse.json({ error: "Invalid practical result." }, { status: error instanceof RequestBodyError ? error.status : 400 });
  }
  const parsed = input.safeParse(body);
  const receipt = parsed.success ? verifyPracticalRunReceipt(parsed.data.receipt, user.id) : null;
  if (!receipt) return NextResponse.json({ error: "This result is invalid or expired. Check your work again before saving." }, { status: 400 });
  try {
    if (!await savePracticalRun(client, user.id, receipt)) {
      return NextResponse.json({ error: "Saving results is unavailable in this environment." }, { status: 503 });
    }
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 429) {
      return NextResponse.json({ error: "This temporary demo has reached its saved result limit." }, { status: 429 });
    }
    return NextResponse.json({ error: "Could not confirm your save. Try saving the same result again." }, { status: 503 });
  }
  revalidatePath("/skill-passport");
  return NextResponse.json({ id: receipt.id });
});
