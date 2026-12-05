import { z } from "zod";
import { SHEET_CELLS, SPREADSHEET_VERSION } from "./spreadsheetChallenge";

export const SQL_PRACTICAL_VERSION = "paid-order-rollup-v1";
export const PRACTICAL_RUN_LIMIT = 25;

const spreadsheetChecks = [
  "Finance paid total (G2)", "Finance open count (H2)", "Operations paid total (G3)",
  "Operations open count (H3)", "Sales paid total (G4)", "Sales open count (H4)", "All-department paid total (G5)",
];
export const PRACTICAL_RUN_CHALLENGES = {
  [SQL_PRACTICAL_VERSION]: { title: "Paid revenue by customer", skill: "SQL Fundamentals", skillKey: "sql", href: "/practical/sql", checks: ["Example data", "Second dataset"] },
  [SPREADSHEET_VERSION]: { title: "Supplier invoice review", skill: "Spreadsheet Analysis", skillKey: "spreadsheets", href: "/practical/spreadsheet", checks: spreadsheetChecks },
};

export const practicalRunGrade = z.discriminatedUnion("version", [
  z.object({ version: z.literal(SQL_PRACTICAL_VERSION), checks: z.array(z.boolean()).length(2) }),
  z.object({ version: z.literal(SPREADSHEET_VERSION), checks: z.array(z.boolean()).length(SHEET_CELLS.length) }),
]);

export type PracticalRunGrade = z.infer<typeof practicalRunGrade>;

export function isMissingPracticalRunTable(error: { code?: string } | null) {
  return Boolean(error && ["42P01", "PGRST205"].includes(error.code ?? ""));
}
