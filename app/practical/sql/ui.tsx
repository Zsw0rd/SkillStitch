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

  return <div className="mx-auto max-w-4xl space-y-6">
    <header>
      <nav aria-label="Practice navigation" className="mb-3 flex flex-wrap gap-4">
        <Link className="section-link" href="/practical">Practical Studio</Link>
        <Link className="section-link" href="/careers/job-gap" prefetch={false}>Job gap analysis</Link>
      </nav>
      <h1 className="page-title">SQL sandbox</h1>
      <p className="page-description">Run a query against synthetic order data and check the output.</p>
    </header>
    <section className="panel p-5 sm:p-6">
      <h2 className="text-lg font-semibold">Paid revenue by customer</h2>
      <p className="mt-2 text-sm leading-relaxed">A support analyst needs a customer-level revenue report. Return two columns in this order: customer ID and total paid amount in cents. Include every customer, with zero for customers without paid orders. Sort by customer ID ascending.</p>
      <dl className="mt-4 grid gap-3 sm:grid-cols-2 text-sm">
        <div><dt className="font-semibold">customers</dt><dd className="font-mono text-xs">customer_id INTEGER</dd></div>
        <div><dt className="font-semibold">orders</dt><dd className="font-mono text-xs">customer_id INTEGER, amount_cents INTEGER, state TEXT</dd></div>
      </dl>
      <p className="mt-4 text-sm">Example customers are 101, 102 and 103. Customer 101 has two paid orders of 900 cents each and a refunded order of 400 cents. Customer 102 has one pending order of 250 cents. Customer 103 has zero orders.</p>
      <details className="mt-4 text-sm">
        <summary className="cursor-pointer font-semibold">Need a starting point?</summary>
        <p className="mt-2 text-muted">Identify the table that contains every customer. Check that your join preserves customers when there’s no matching order, then calculate the paid total for each customer.</p>
      </details>
      <p className="mt-3 text-xs text-muted">Run both dataset checks, then choose whether to save the result.</p>
    </section>
    <form className="panel p-5 sm:p-6" onSubmit={event => { event.preventDefault(); void run(); }}>
      <label htmlFor="sql-query" className="font-semibold text-sm">SQLite query</label>
      <textarea id="sql-query" className="my-3 block w-full resize-y rounded-xl border border-line bg-paper p-3 font-mono text-sm"
        value={sql} onChange={event => { setSql(event.target.value); setResult(null); setError(""); }}
        maxLength={4000} rows={8} required disabled={busy} spellCheck={false} autoCapitalize="off" />
      <Button type="submit" disabled={busy || !sql.trim()}>{busy ? "Running query…" : "Run query"}</Button>
      {error && <p role="alert" className="mt-3 text-sm text-rust">{error}</p>}
    </form>
    {result && <section className="panel p-5 sm:p-6" aria-labelledby="sql-results">
      <h2 id="sql-results" ref={resultHeading} tabIndex={-1} className="text-lg font-semibold">Query results</h2>
      <p role="status" className="mt-1 text-sm">{result.checks.filter(check => check.passed).length} of {result.checks.length} checks passed.</p>
      <ul className="my-4 grid gap-2 sm:grid-cols-2">
        {result.checks.map(check => <li key={check.name} className="rounded-lg border border-line p-3 text-sm">
          <p className={`font-semibold ${check.passed ? "text-forest" : "text-rust"}`}>{check.name} · {check.passed ? "Passed" : "Review"}</p>
          {check.feedback && <p className="mt-1 leading-relaxed">{check.feedback}</p>}
        </li>)}
      </ul>
      <p className="my-3 text-sm"><strong>Expected example output:</strong> Customer 101 → 1,800 cents, 102 → 0 cents, 103 → 0 cents.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="mb-2 text-left font-semibold">Example dataset output</caption>
          <thead><tr>{result.columns.map((name, index) => <th key={index} scope="col" className="border-b border-line px-2 py-2">{name}</th>)}</tr></thead>
          <tbody>{result.rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column} className="border-b border-line px-2 py-2 font-mono">{cell === null ? "NULL" : String(cell)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {!result.rows.length && <p className="mt-3 text-sm text-muted">Your query returned zero rows for the example dataset.</p>}
      <SavePracticalResult key={result.receipt} receipt={result.receipt} />
    </section>}
  </div>;
}
