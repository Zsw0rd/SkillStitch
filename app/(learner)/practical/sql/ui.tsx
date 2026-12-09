"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { SavePracticalResult } from "@/components/SavePracticalResult";

type Result = { receipt: string | null; version: string; columns: string[]; rows: (string | number | null)[][]; checks: { name: string; passed: boolean; feedback?: string }[] };

export function SqlPractice() {
  const [sql, setSql] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (result) resultHeading.current?.focus(); }, [result]);

  async function run() {
    if (pending.current || !sql.trim()) return;
    pending.current = true;
    setBusy(true);
    setResult(null);
    setError("");
    try {
      const response = await fetch("/api/practical/sql", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sql }),
      });
      const data = await response.json();
      if (response.ok) setResult(data);
      else setError(data.error || "Could not run the query.");
    } catch {
      setError("Could not run the query. Try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <div className="mx-auto max-w-6xl">
    <header className="page-header">
      <div>
        <nav aria-label="Practice navigation" className="mb-2 flex flex-wrap gap-4">
          <Link className="section-link min-h-[44px]" href="/practical">Practical Studio</Link>
          <Link className="section-link min-h-[44px]" href="/careers/job-gap" prefetch={false}>Job preparation</Link>
        </nav>
        <h1 className="page-title">SQL sandbox</h1>
        <p className="page-description">Run a query against synthetic order data and check the output.</p>
      </div>
    </header>
    <div className="grid gap-6 lg:grid-cols-[minmax(280px,.8fr)_minmax(0,1.4fr)] lg:items-start">
      <section className="rounded-2xl bg-paper-soft p-5 sm:p-6" aria-labelledby="sql-task">
        <p className="eyebrow">Task</p>
        <h2 id="sql-task" className="mt-1 text-lg font-semibold">Paid revenue by customer</h2>
        <p className="mt-3 max-w-[65ch] text-[15px] leading-7">A support analyst needs a customer-level revenue report. Return two columns in this order: customer ID and total paid amount in cents. Include every customer, with zero for customers without paid orders. Sort by customer ID ascending.</p>
        <dl className="divided mt-5 rounded-xl border border-line bg-surface text-sm">
          <div className="px-4 py-3"><dt className="font-semibold">customers</dt><dd className="font-mono leading-[1.7] mt-1 text-[13px] text-muted">customer_id INTEGER</dd></div>
          <div className="px-4 py-3"><dt className="font-semibold">orders</dt><dd className="font-mono leading-[1.7] mt-1 text-[13px] text-muted">customer_id INTEGER, amount_cents INTEGER, state TEXT</dd></div>
        </dl>
        <p className="mt-5 max-w-[65ch] text-sm leading-6">Example customers are 101, 102 and 103. Customer 101 has two paid orders of 900 cents each and a refunded order of 400 cents. Customer 102 has one pending order of 250 cents. Customer 103 has zero orders.</p>
        <details className="mt-4 text-sm">
          <summary className="min-h-[44px] cursor-pointer py-2.5 font-semibold text-forest">Need a starting point?</summary>
          <p className="mt-1 max-w-[65ch] leading-6 text-muted">Identify the table that contains every customer. Check that your join preserves customers when there’s no matching order, then calculate the paid total for each customer.</p>
        </details>
        <p className="mt-3 text-[13px] text-muted">Run both dataset checks, then choose whether to save the result.</p>
      </section>

      <div className="min-w-0 space-y-6">
        <form className="overflow-hidden rounded-2xl border border-line bg-surface shadow-soft" onSubmit={event => { event.preventDefault(); void run(); }}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-paper-soft px-4 py-2.5">
            <label htmlFor="sql-query" className="text-sm font-semibold">SQLite query</label>
            <Button type="submit" size="sm" disabled={busy || !sql.trim()}>{busy ? "Running query…" : "Run query"}</Button>
          </div>
          <textarea id="sql-query" className="font-mono text-[14px] leading-[1.7] block min-h-[220px] w-full resize-y bg-surface px-4 py-3 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-forest disabled:opacity-70"
            value={sql} onChange={event => { setSql(event.target.value); setResult(null); setError(""); }}
            maxLength={4000} rows={10} required disabled={busy} spellCheck={false} autoCapitalize="off" />
          <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2 text-[13px] text-muted">
            <span>SQLite · synthetic data</span>
            <span className="tabular-nums">{sql.length.toLocaleString()} / 4,000</span>
          </div>
          {error && <p role="alert" className="callout m-4" data-tone="danger">{error}</p>}
        </form>

        {result && <section className="panel p-5 sm:p-6" aria-labelledby="sql-results">
          <h2 id="sql-results" ref={resultHeading} tabIndex={-1} className="text-lg font-semibold outline-none">Query results</h2>
          <p role="status" className="mt-1 text-sm">{result.checks.filter(check => check.passed).length} of {result.checks.length} checks passed.</p>
          <ul className="my-4 grid gap-3 sm:grid-cols-2">
            {result.checks.map(check => <li key={check.name} className="callout !block" data-tone={check.passed ? "success" : "warning"}>
              <p className="font-semibold">{check.name} · {check.passed ? "Passed" : "Review"}</p>
              {check.feedback && <p className="mt-1 leading-6">{check.feedback}</p>}
            </li>)}
          </ul>
          <p className="my-3 text-sm"><strong>Expected example output:</strong> Customer 101 → 1,800 cents, 102 → 0 cents, 103 → 0 cents.</p>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="data-table">
              <caption className="border-b border-line bg-surface px-4 py-2.5 text-left text-sm font-semibold">Example dataset output</caption>
              <thead><tr>{result.columns.map((name, index) => <th key={index} scope="col" className="font-mono leading-[1.7] !text-[13px]">{name}</th>)}</tr></thead>
              <tbody>{result.rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column} className="font-mono leading-[1.7] !text-[13px] tabular-nums">{cell === null ? "NULL" : String(cell)}</td>)}</tr>)}</tbody>
            </table>
          </div>
          {!result.rows.length && <p className="mt-3 text-sm text-muted">Your query returned zero rows for the example dataset.</p>}
          <SavePracticalResult key={result.receipt} receipt={result.receipt} />
        </section>}
      </div>
    </div>
  </div>;
}
