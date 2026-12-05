import { strict as assert } from "node:assert";
import { test } from "node:test";
import { safeNextPath } from "../lib/auth/navigation";
import { EXAMPLE_SHEET, type InvoiceFormulas } from "../lib/spreadsheetChallenge";
import { fillFormulaDown } from "../lib/spreadsheetFormula";
import { gradeInvoiceSheet } from "../lib/spreadsheetPractical";

const paid = '=SUMIFS($D$2:$D$9,$B$2:$B$9,F2,$C$2:$C$9,"Paid")';
const open = '=COUNTIFS($B$2:$B$9,F2,$C$2:$C$9,"Open")';
const correct: InvoiceFormulas = {
  G2: paid, H2: open,
  G3: fillFormulaDown(paid, 1), H3: fillFormulaDown(open, 1),
  G4: fillFormulaDown(paid, 2), H4: fillFormulaDown(open, 2),
  G5: "=SUM(G2:G4)",
};

test("the invoice report calculates all seven cells and counts equal-valued paid invoices separately", () => {
  const result = gradeInvoiceSheet(correct);
  assert.equal(result.passed, 7);
  assert.deepEqual(result.cells.map(({ value }) => value), [1000, 1, 2400, 2, 0, 0, 3400]);
  assert.equal(EXAMPLE_SHEET.invoices.length, 8);
  assert.equal(safeNextPath("/practical/spreadsheet"), "/practical/spreadsheet");
});

test("different valid formulas work, including a direct reconciliation against the invoice ledger", () => {
  const differentlyWritten = { ...correct, G5: '=sumifs(D2:D9, C2:C9, "paid")' };
  assert.equal(gradeInvoiceSheet(differentlyWritten).passed, 7);
});

test("the second invoice dataset catches constants and hardcoded department labels", () => {
  const result = gradeInvoiceSheet({ ...correct,
    G2: paid.replace("F2", '"Finance"'),
    H2: '=countifs(B2:B9,"finance",C2:C9,"Open")',
    G5: "=SUM(3400)",
  });
  for (const id of ["G2", "H2", "G5"]) {
    const cell = result.cells.find(item => item.cell === id)!;
    assert.equal(cell.samplePassed, true);
    assert.equal(cell.passed, false);
    assert.match(cell.feedback, /example matched/i);
    assert.ok(!("variantValue" in cell) && !("variantExpected" in cell));
  }
});

test("fill down moves relative rows, preserves dollar signs, and leaves quoted terms intact", () => {
  assert.equal(fillFormulaDown(paid, 2), paid.replace("F2", "F4"));
  assert.equal(fillFormulaDown('=COUNTIFS($B2:B$5,"F2")', 2), '=COUNTIFS($B4:B$5,"F2")');
  assert.throws(() => fillFormulaDown("=SUM(D2:D9)", 1), /outside the sheet/);
});

test("mismatched ranges, invalid formulas and circular references have actionable feedback", () => {
  const result = gradeInvoiceSheet({ ...correct,
    G2: '=SUMIFS(D2:D8,B2:B9,F2,C2:C9,"Paid")',
    H2: '=COUNTIFS(B2:B9,F2,C2:C9,"Open",)',
    G3: "=SUM(G3)",
    G4: '=IMPORTDATA("https://example.invalid")',
    H4: "",
  });
  const feedback = new Map(result.cells.map(cell => [cell.cell, cell.feedback]));
  assert.match(feedback.get("G2")!, /same shape/);
  assert.match(feedback.get("H2")!, /commas/);
  assert.match(feedback.get("G3")!, /refers back to itself/);
  assert.match(feedback.get("G4")!, /use SUM, SUMIFS, or COUNTIFS/);
  assert.match(feedback.get("H4")!, /Enter a formula/);
  assert.equal(result.cells.find(cell => cell.cell === "G5")?.passed, false);
});
