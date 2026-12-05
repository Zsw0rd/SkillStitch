import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiTelemetry, operationBudget } from "@/lib/apiOperations";
import { readBoundedText, RequestBodyError } from "@/lib/requestBody";
import { SHEET_CELLS, SPREADSHEET_VERSION } from "@/lib/spreadsheetChallenge";
import { issuePracticalRunReceipt } from "@/lib/practicalRunReceipt";
import { FORMULA_LIMIT } from "@/lib/spreadsheetFormula";
import { gradeInvoiceSheet } from "@/lib/spreadsheetPractical";
import { createClient } from "@/lib/supabase/server";
import { requireProAccess } from "@/lib/subscriptionEntitlements";

const input = z.object({ formulas: z.record(z.enum(SHEET_CELLS), z.string().max(FORMULA_LIMIT)) }).strict();

export const POST = withApiTelemetry("spreadsheet_practical", async request => {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to check your spreadsheet." }, { status: 401 });
  const denied = await requireProAccess(client, user);
  if (denied) return denied;

  let body: unknown;
  try {
    body = JSON.parse(await readBoundedText(request, 16000));
  } catch (error) {
    const status = error instanceof RequestBodyError ? error.status : 400;
    return NextResponse.json({ error: "Check that each cell contains a formula within the text limit." }, { status });
  }
  const parsed = input.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Send formulas for the seven worksheet cells." }, { status: 400 });
  const limited = await operationBudget(client, user.id, "practical");
  if (limited) return limited;

  const result = gradeInvoiceSheet(parsed.data.formulas);
  const receipt = issuePracticalRunReceipt(user.id, { version: SPREADSHEET_VERSION, checks: result.cells.map(cell => cell.passed) });
  return NextResponse.json({ ...result, receipt });
});
