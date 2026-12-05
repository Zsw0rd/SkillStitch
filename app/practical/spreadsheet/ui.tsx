"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { SavePracticalResult } from "@/components/SavePracticalResult";
import { EXAMPLE_SHEET, SHEET_CELLS, type InvoiceFormulas, type SheetCell } from "@/lib/spreadsheetChallenge";
import { fillFormulaDown, FORMULA_LIMIT } from "@/lib/spreadsheetFormula";
import type { gradeInvoiceSheet } from "@/lib/spreadsheetPractical";

type Result = ReturnType<typeof gradeInvoiceSheet> & { receipt: string | null };
const emptyFormulas: InvoiceFormulas = { G2: "", H2: "", G3: "", H3: "", G4: "", H4: "", G5: "" };
const number = new Intl.NumberFormat("en", { maximumFractionDigits: 4 });

export function SpreadsheetPractice() {
  const [formulas, setFormulas] = useState(emptyFormulas);
  const [result, setResult] = useState<Result | null>(null);
  const [hasEdits, setHasEdits] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (result) resultHeading.current?.focus(); }, [result]);

  const canFill = (formulas.G2.trim() && (!formulas.G3.trim() || !formulas.G4.trim()))
    || (formulas.H2.trim() && (!formulas.H3.trim() || !formulas.H4.trim()));
  const hasWork = SHEET_CELLS.some(cell => formulas[cell].trim());
  const review = result ? [...result.cells].sort((left, right) => Number(left.passed) - Number(right.passed)) : [];

  function edit(cell: SheetCell, value: string) {
    setFormulas(current => ({ ...current, [cell]: value }));
    setHasEdits(true);
    setError("");
    setNotice("");
  }

  function fillDown() {
    setError("");
    setNotice("");
    const next = { ...formulas };
    let filled = 0;
    const groups = [["G2", "G3", "G4"], ["H2", "H3", "H4"]] as const;
    try {
      for (const [first, ...remaining] of groups) {
        if (!formulas[first].trim()) continue;
        for (const [index, cell] of remaining.entries()) {
          if (formulas[cell].trim()) continue;
          next[cell] = fillFormulaDown(formulas[first], index + 1);
          filled++;
        }
      }
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Check the first row of formulas.");
      return;
    }
    if (!filled) return;
    setFormulas(next);
    setHasEdits(true);
    setNotice(`Filled ${filled} empty ${filled === 1 ? "cell" : "cells"}.`);
  }

  async function check() {
    if (running.current || !hasWork) return;
    running.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/practical/spreadsheet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ formulas }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not check the formulas.");
      setResult(data);
      setHasEdits(false);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not check the formulas. Try again.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function formulaField(cell: SheetCell, label: string) {
    const feedback = hasEdits ? undefined : result?.cells.find(item => item.cell === cell);
    return <label htmlFor={`formula-${cell}`} className="block min-w-0">
      <span className="block text-xs font-semibold">{cell} · {label}</span>
      <input id={`formula-${cell}`} className="mt-1 block w-full rounded-lg border border-line bg-paper px-3 py-2 font-mono text-sm"
        value={formulas[cell]} onChange={event => edit(cell, event.target.value)}
        maxLength={FORMULA_LIMIT} disabled={busy} spellCheck={false} autoCapitalize="off"
        aria-invalid={feedback && !feedback.passed ? true : undefined}
        aria-describedby={feedback && !feedback.passed ? `supported-formulas feedback-${cell}` : "supported-formulas"} placeholder="=…" />
    </label>;
  }

  return <div className="mx-auto max-w-5xl space-y-6">
    <header>
      <nav aria-label="Practice navigation" className="mb-3 flex flex-wrap gap-4">
        <Link href="/practical" className="section-link">Practical Studio</Link>
        <Link href="/careers/job-gap" className="section-link" prefetch={false}>Job gap analysis</Link>
      </nav>
      <h1 className="page-title">Spreadsheet practice</h1>
      <p className="page-description">Build a supplier invoice report from a fictional finance ledger.</p>
    </header>

    <section className="panel p-5 sm:p-6" aria-labelledby="invoice-ledger">
      <h2 id="invoice-ledger" className="text-lg font-semibold">Invoice ledger</h2>
      <p className="mt-1 text-sm text-muted">Summarize paid amounts and count open invoices for each department. Use whole currency units. Void invoices are excluded from both figures.</p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Source worksheet cells A1 through D9</caption>
          <thead><tr className="border-b border-line">
            <th scope="col" className="py-2 pr-3 text-muted">Row</th>
            <th scope="col" className="px-2 py-2"><span className="text-xs font-mono text-muted">A</span> Invoice</th>
            <th scope="col" className="px-2 py-2"><span className="text-xs font-mono text-muted">B</span> Department</th>
            <th scope="col" className="px-2 py-2"><span className="text-xs font-mono text-muted">C</span> Status</th>
            <th scope="col" className="px-2 py-2 text-right"><span className="text-xs font-mono text-muted">D</span> Amount</th>
          </tr></thead>
          <tbody>{EXAMPLE_SHEET.invoices.map(([id, team, status, amount], index) => <tr key={id} className="border-b border-line last:border-0">
            <th scope="row" className="py-2 pr-3 text-left font-mono text-xs text-muted">{index + 2}</th>
            <td className="whitespace-nowrap px-2 py-2">{id}</td>
            <td className="px-2 py-2">{team}</td>
            <td className="px-2 py-2">{status}</td>
            <td className="px-2 py-2 text-right tabular-nums">{number.format(amount)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>

    <form className="panel p-5 sm:p-6" onSubmit={event => { event.preventDefault(); void check(); }}>
      <h2 className="text-lg font-semibold">Department summary</h2>
      <p id="supported-formulas" className="mt-1 text-sm text-muted">Use SUM, SUMIFS, or COUNTIFS. Start formulas with =, separate arguments with commas, and use exact matches for criteria.</p>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer font-semibold">Need a hint?</summary>
        <p className="mt-2 text-muted">For each summary row, match the department in column F and the invoice status in column C. Keep the ledger ranges fixed when you fill down. Reconcile G5 with the three paid totals.</p>
      </details>
      <div className="mt-4 divide-y divide-line">
        {EXAMPLE_SHEET.teams.map((team, index) => <fieldset key={team} className="py-3">
          <legend className="pt-2 text-sm font-semibold"><span className="font-mono text-xs text-muted">F{index + 2}</span> {team}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {formulaField(`G${index + 2}` as SheetCell, `${team} paid total`)}
            {formulaField(`H${index + 2}` as SheetCell, `${team} open count`)}
          </div>
        </fieldset>)}
        <div className="py-4 sm:max-w-sm">{formulaField("G5", "Total paid across departments")}</div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || !hasWork}>{busy ? "Checking formulas…" : "Check formulas"}</Button>
        <Button type="button" variant="soft" disabled={busy || !canFill} onClick={fillDown}>Fill empty cells down</Button>
      </div>
      <p className="mt-3 text-xs text-muted">Check both datasets, then choose whether to save the result.</p>
      {notice && <p role="status" className="mt-2 text-sm">{notice}</p>}
      {error && <p role="alert" className="mt-2 text-sm text-rust">{error}</p>}
    </form>

    {result && <section className="panel p-5 sm:p-6" aria-labelledby="spreadsheet-results">
      <h2 id="spreadsheet-results" ref={resultHeading} tabIndex={-1} className="text-lg font-semibold">Formula results</h2>
      <p className="mt-1 text-sm" role="status">{result.passed} of {SHEET_CELLS.length} formulas passed both datasets.{hasEdits && " These results are from your previous check."}</p>
      {hasEdits && <p className="mt-2 text-xs text-muted">Use the feedback below while you revise. Check your formulas again to see the updated result.</p>}
      <ul className="mt-4 divide-y divide-line">
        {review.map(cell => <li className="py-3" key={cell.cell}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className={`text-sm font-semibold ${cell.passed ? "text-forest" : "text-rust"}`}>{cell.cell} · {cell.passed ? "Passed" : "Review"}</p>
            <button type="button" className="section-link" onClick={() => document.getElementById(`formula-${cell.cell}`)?.focus()}>Edit {cell.cell}</button>
          </div>
          <p id={`feedback-${cell.cell}`} className="mt-1 text-sm">{cell.feedback}</p>
          {!cell.error && <p className="mt-1 text-xs text-muted">Example output {number.format(cell.value!)} · Expected {number.format(cell.expected)}</p>}
        </li>)}
      </ul>
      {!hasEdits && <SavePracticalResult key={result.receipt} receipt={result.receipt} />}
    </section>}
  </div>;
}
