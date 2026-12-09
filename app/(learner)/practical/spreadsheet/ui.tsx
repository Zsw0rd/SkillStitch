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
    const failed = feedback && !feedback.passed;
    return <label htmlFor={`formula-${cell}`} className="block min-w-0">
      <span className="block text-[13px] font-semibold">{cell} · {label}</span>
      <span className={`mt-1 flex items-stretch overflow-hidden rounded-lg border bg-surface focus-within:ring-2 focus-within:ring-forest ${failed ? "border-rust" : "border-line-strong"}`}>
        <span aria-hidden="true" className="flex w-11 shrink-0 items-center justify-center border-r border-line-strong bg-paper-soft font-mono text-[13px] italic text-muted">fx</span>
        <input id={`formula-${cell}`} className="block min-h-[44px] w-full min-w-0 bg-transparent px-3 py-2 font-mono text-[14px] focus:outline-none disabled:opacity-70"
          value={formulas[cell]} onChange={event => edit(cell, event.target.value)}
          maxLength={FORMULA_LIMIT} disabled={busy} spellCheck={false} autoCapitalize="off"
          aria-invalid={failed ? true : undefined}
          aria-describedby={failed ? `supported-formulas feedback-${cell}` : "supported-formulas"} placeholder="=…" />
      </span>
    </label>;
  }

  return <div className="mx-auto max-w-5xl space-y-8">
    <header className="page-header !mb-0">
      <div>
        <nav aria-label="Practice navigation" className="mb-2 flex flex-wrap gap-4">
          <Link href="/practical" className="section-link min-h-[44px]">Practical Studio</Link>
          <Link href="/careers/job-gap" className="section-link min-h-[44px]" prefetch={false}>Job preparation</Link>
        </nav>
        <h1 className="page-title">Spreadsheet practice</h1>
        <p className="page-description">Build a supplier invoice report from a fictional finance ledger.</p>
      </div>
    </header>

    <section aria-labelledby="invoice-ledger">
      <h2 id="invoice-ledger" className="text-lg font-semibold">Invoice ledger</h2>
      <p className="mt-1 max-w-[65ch] text-sm leading-6 text-muted">Summarize paid amounts and count open invoices for each department. Use whole currency units. Void invoices are excluded from both figures.</p>
      <div className="mt-4 max-h-[420px] overflow-auto rounded-xl border border-line-strong bg-surface">
        <table className="w-full border-separate border-spacing-0 text-left text-sm">
          <caption className="sr-only">Source worksheet cells A1 through D9</caption>
          <thead><tr>
            <th scope="col" className="sticky left-0 top-0 z-[2] w-12 border-b border-r border-line-strong bg-paper-soft px-3 py-2 text-[13px] font-medium text-muted"><span className="sr-only">Row</span></th>
            <th scope="col" className="sticky top-0 z-[1] border-b border-r border-line-strong bg-paper-soft px-3 py-2"><span className="font-mono text-[13px] text-muted">A</span> Invoice</th>
            <th scope="col" className="sticky top-0 z-[1] border-b border-r border-line-strong bg-paper-soft px-3 py-2"><span className="font-mono text-[13px] text-muted">B</span> Department</th>
            <th scope="col" className="sticky top-0 z-[1] border-b border-r border-line-strong bg-paper-soft px-3 py-2"><span className="font-mono text-[13px] text-muted">C</span> Status</th>
            <th scope="col" className="sticky top-0 z-[1] border-b border-line-strong bg-paper-soft px-3 py-2 text-right"><span className="font-mono text-[13px] text-muted">D</span> Amount</th>
          </tr></thead>
          <tbody>{EXAMPLE_SHEET.invoices.map(([id, team, status, amount], index) => <tr key={id}>
            <th scope="row" className="sticky left-0 z-[1] border-b border-r border-line-strong bg-paper-soft px-3 py-2 text-center font-mono text-[13px] font-medium text-muted">{index + 2}</th>
            <td className="whitespace-nowrap border-b border-r border-line px-3 py-2">{id}</td>
            <td className="border-b border-r border-line px-3 py-2">{team}</td>
            <td className="border-b border-r border-line px-3 py-2">{status}</td>
            <td className="border-b border-line px-3 py-2 text-right tabular-nums">{number.format(amount)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>

    <form className="panel p-5 sm:p-6" onSubmit={event => { event.preventDefault(); void check(); }}>
      <h2 className="text-lg font-semibold">Department summary</h2>
      <p id="supported-formulas" className="mt-1 max-w-[65ch] text-sm leading-6 text-muted">Use SUM, SUMIFS, or COUNTIFS. Start formulas with =, separate arguments with commas, and use exact matches for criteria.</p>
      <details className="mt-3 text-sm">
        <summary className="min-h-[44px] cursor-pointer py-2.5 font-semibold text-forest">Need a hint?</summary>
        <p className="mt-1 max-w-[65ch] leading-6 text-muted">For each summary row, match the department in column F and the invoice status in column C. Keep the ledger ranges fixed when you fill down. Reconcile G5 with the three paid totals.</p>
      </details>
      <div className="divided mt-4">
        {EXAMPLE_SHEET.teams.map((team, index) => <fieldset key={team} className="py-4">
          <legend className="pb-2 text-sm font-semibold"><span className="font-mono text-[13px] text-muted">F{index + 2}</span> {team}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {formulaField(`G${index + 2}` as SheetCell, `${team} paid total`)}
            {formulaField(`H${index + 2}` as SheetCell, `${team} open count`)}
          </div>
        </fieldset>)}
        <div className="py-4 sm:max-w-sm">{formulaField("G5", "Total paid across departments")}</div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-line pt-5">
        <Button type="submit" disabled={busy || !hasWork}>{busy ? "Checking formulas…" : "Check formulas"}</Button>
        <Button type="button" variant="soft" disabled={busy || !canFill} onClick={fillDown}>Fill empty cells down</Button>
      </div>
      <p className="mt-3 text-[13px] text-muted">Check both datasets, then choose whether to save the result.</p>
      {notice && <p role="status" className="callout mt-3" data-tone="info">{notice}</p>}
      {error && <p role="alert" className="callout mt-3" data-tone="danger">{error}</p>}
    </form>

    {result && <section className="panel p-5 sm:p-6" aria-labelledby="spreadsheet-results">
      <h2 id="spreadsheet-results" ref={resultHeading} tabIndex={-1} className="text-lg font-semibold outline-none">Formula results</h2>
      <p className="mt-1 text-sm" role="status">{result.passed} of {SHEET_CELLS.length} formulas passed both datasets.{hasEdits && " These results are from your previous check."}</p>
      {hasEdits && <p className="callout mt-3" data-tone="warning">Use the feedback below while you revise. Check your formulas again to see the updated result.</p>}
      <ul className="divided mt-3">
        {review.map(cell => <li className="py-3.5" key={cell.cell}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={`text-sm font-semibold ${cell.passed ? "text-forest" : "text-rust"}`}><span className="font-mono">{cell.cell}</span> · {cell.passed ? "Passed" : "Review"}</p>
            <button type="button" className="section-link min-h-[44px]" onClick={() => document.getElementById(`formula-${cell.cell}`)?.focus()}>Edit {cell.cell}</button>
          </div>
          <p id={`feedback-${cell.cell}`} className="mt-1 max-w-[65ch] text-sm leading-6">{cell.feedback}</p>
          {!cell.error && <p className="mt-1 text-[13px] text-muted">Example output {number.format(cell.value!)} · Expected {number.format(cell.expected)}</p>}
        </li>)}
      </ul>
      {!hasEdits && <SavePracticalResult key={result.receipt} receipt={result.receipt} />}
    </section>}
  </div>;
}
