import { EXAMPLE_SHEET, SHEET_CELLS, SPREADSHEET_VERSION, type InvoiceFormulas, type InvoiceSheet, type SheetCell } from "./spreadsheetChallenge";
import { evaluateFormula, FormulaError } from "./spreadsheetFormula";

const SECOND_SHEET: InvoiceSheet = {
  teams: ["Sales", "Finance", "Operations"],
  invoices: [
    ["INV-211", "Sales", "Open", 340],
    ["INV-212", "Sales", "Paid", 620],
    ["INV-213", "Operations", "Paid", 550],
    ["INV-214", "Finance", "Paid", 480],
    ["INV-215", "Operations", "Open", 260],
    ["INV-216", "Sales", "Open", 125],
    ["INV-217", "Sales", "Void", 160],
    ["INV-218", "Finance", "Paid", 310],
  ],
};

function addressIsFormula(address: string): address is SheetCell {
  return SHEET_CELLS.some(cell => cell === address);
}

function sheetResults(sheet: InvoiceSheet, formulas: InvoiceFormulas) {
  const headers = { A1: "Invoice", B1: "Department", C1: "Status", D1: "Amount", F1: "Department", G1: "Paid total", H1: "Open count", F5: "Total paid" };
  const input = new Map<string, string | number>(Object.entries(headers));
  for (const [index, invoice] of sheet.invoices.entries()) {
    for (const [column, value] of invoice.entries()) input.set("ABCD"[column] + (index + 2), value);
  }
  for (const [index, team] of sheet.teams.entries()) input.set("F" + (index + 2), team);

  const cache = new Map<SheetCell, number>();
  const evaluating = new Set<SheetCell>();
  const read = (address: string): number | string | null => {
    if (!addressIsFormula(address)) return input.get(address) ?? null;
    const cached = cache.get(address);
    if (cached !== undefined) return cached;
    if (evaluating.has(address)) throw new FormulaError("A formula refers back to itself. Check its cell references.");
    const formula = formulas[address];
    if (!formula.trim()) throw new FormulaError(`Enter a formula in ${address}.`);
    evaluating.add(address);
    try {
      const value = evaluateFormula(formula, read);
      cache.set(address, value);
      return value;
    } finally {
      evaluating.delete(address);
    }
  };

  const expected = new Map<SheetCell, number>();
  let total = 0;
  for (const [index, team] of sheet.teams.entries()) {
    const matching = sheet.invoices.filter(invoice => invoice[1] === team);
    const paid = matching.reduce((sum, invoice) => sum + (invoice[2] === "Paid" ? invoice[3] : 0), 0);
    total += paid;
    expected.set(`G${index + 2}` as SheetCell, paid);
    expected.set(`H${index + 2}` as SheetCell, matching.filter(invoice => invoice[2] === "Open").length);
  }
  expected.set("G5", total);
  return SHEET_CELLS.map(cell => {
    try {
      return { cell, expected: expected.get(cell)!, value: read(cell) as number, error: null };
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      return { cell, expected: expected.get(cell)!, value: null, error: error.message };
    }
  });
}

export function gradeInvoiceSheet(formulas: InvoiceFormulas) {
  const second = sheetResults(SECOND_SHEET, formulas);
  const cells = sheetResults(EXAMPLE_SHEET, formulas).map((item, index) => {
    const samplePassed = item.value === item.expected;
    const variantPassed = second[index].value === second[index].expected;
    const passed = samplePassed && variantPassed;
    const sampleFeedback = item.cell === "G5" ? "Reconcile the paid total across departments. Exclude open and void invoices."
      : item.cell.startsWith("G") ? "Sum invoice amounts for this department with status Paid."
      : "Count only the invoices for this department with status Open.";
    const changedDataFeedback = item.cell === "G5"
      ? "The example matched. Reference the calculated totals or the full ledger so this cell updates when the amounts change."
      : "The example matched. Check that the formula uses the department cell and covers every invoice row when the data changes.";
    const feedback = item.error ?? (passed ? "Both datasets matched." : samplePassed ? changedDataFeedback : sampleFeedback);
    return { ...item, passed, samplePassed, feedback };
  });
  return { version: SPREADSHEET_VERSION, passed: cells.filter(cell => cell.passed).length, cells };
}
