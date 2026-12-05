import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { operationBudget, withApiTelemetry } from "@/lib/apiOperations";
import { mlServiceUrl } from "@/lib/mlServiceUrl";
import { readBoundedText, RequestBodyError } from "@/lib/requestBody";
import { issuePracticalRunReceipt } from "@/lib/practicalRunReceipt";
import { SQL_PRACTICAL_VERSION } from "@/lib/practicalRun";
import { requireProAccess } from "@/lib/subscriptionEntitlements";

const query = z.object({ sql: z.string().trim().min(1).max(4000) }).strict();
const resultSchema = z.object({
  version: z.literal(SQL_PRACTICAL_VERSION),
  columns: z.array(z.string()).max(12),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.null()])).max(12)).max(50),
  checks: z.tuple([
    z.object({ name: z.literal("Example data"), passed: z.boolean(), feedback: z.string().optional() }),
    z.object({ name: z.literal("Second dataset"), passed: z.boolean(), feedback: z.string().optional() }),
  ]),
});
const unavailable = () => NextResponse.json({ error: "The SQL sandbox is temporarily unavailable." }, { status: 503 });

export const POST = withApiTelemetry("sql_practical", async request => {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to run a query." }, { status: 401 });
  const denied = await requireProAccess(client, user);
  if (denied) return denied;

  let payload: z.infer<typeof query>;
  try {
    const result = query.safeParse(JSON.parse(await readBoundedText(request, 24500)));
    if (!result.success) return NextResponse.json({ error: "Enter one SQL query up to 4,000 characters." }, { status: 400 });
    payload = result.data;
  } catch (error) {
    const status = error instanceof RequestBodyError ? error.status : 400;
    return NextResponse.json({ error: "Enter one SQL query up to 4,000 characters." }, { status });
  }
  const limited = await operationBudget(client, user.id, "practical");
  if (limited) return limited;

  const token = process.env.ML_SERVICE_TOKEN;
  if (!token) return unavailable();
  try {
    const response = await fetch(mlServiceUrl("/practical/sql"), {
      method: "POST", body: JSON.stringify(payload),
      headers: { "Content-Type": "application/json", "X-ML-Token": token },
      signal: AbortSignal.timeout(5000), cache: "no-store",
    });
    if (response.ok) {
      const result = resultSchema.parse(await response.json());
      const receipt = issuePracticalRunReceipt(user.id, { version: result.version, checks: result.checks.map(check => check.passed) });
      return NextResponse.json({ ...result, receipt });
    }
    if (response.status === 400) {
      const result = await response.json();
      return NextResponse.json({ error: String(result.detail) }, { status: 400 });
    }
    if (response.status === 429) {
      return NextResponse.json({ error: "The SQL sandbox is busy. Try again shortly." }, { status: 429 });
    }
    return unavailable();
  } catch {
    return unavailable();
  }
});
