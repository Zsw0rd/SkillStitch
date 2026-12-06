import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Minimal in-memory stand-in for the slice of the Supabase client used by lib/agent/*.
 * Supports chainable filters, insert/update/upsert/delete, count/head selects, maybeSingle/single and
 * programmable rpc handlers. Everything is synchronous underneath and resolved through a thenable.
 */
type Row = Record<string, any>;
type DbError = { message: string; code?: string };
type Result = { data: any; error: DbError | null; count: number | null };
type Filter = (row: Row) => boolean;
type Op = "select" | "insert" | "update" | "upsert" | "delete";

export type RpcResponse = { data?: any; error?: DbError | null };
export type RpcHandler = RpcResponse | ((args: Record<string, any>) => RpcResponse);
export type DbLogEntry = { kind: "query"; table: string; op: Op; payload?: unknown } | { kind: "rpc"; name: string; args: Record<string, any> };

const UNIQUE_KEYS: Record<string, string[]> = {
  agent_actions: ["user_id", "idempotency_key"],
  agent_notifications: ["user_id", "dedupe_key"],
};

const clone = <T>(value: T): T => (value === undefined ? value : structuredClone(value));
const nil = (value: unknown) => value === undefined || value === null;

export class FakeSupabase {
  tables: Record<string, Row[]> = {};
  log: DbLogEntry[] = [];
  /** Return an error to make a matching query fail (nothing is mutated). */
  failQuery: ((info: { table: string; op: Op }) => DbError | null | undefined) | null = null;
  private rpcHandlers = new Map<string, RpcHandler>();
  private nextId = 1;

  constructor(seed: Record<string, Row[]> = {}) {
    for (const [table, rows] of Object.entries(seed)) this.tables[table] = rows.map(row => ({ ...row }));
  }

  /** Cast to the real client type; the fake only implements what the agent modules call. */
  get client() { return this as unknown as SupabaseClient; }

  rows(table: string) { return (this.tables[table] ??= []); }
  onRpc(name: string, handler: RpcHandler) { this.rpcHandlers.set(name, handler); return this; }
  rpcCalls(name?: string) {
    return this.log.filter((entry): entry is Extract<DbLogEntry, { kind: "rpc" }> => entry.kind === "rpc" && (!name || entry.name === name));
  }
  queries(table?: string, op?: Op) {
    return this.log.filter((entry): entry is Extract<DbLogEntry, { kind: "query" }> => entry.kind === "query" && (!table || entry.table === table) && (!op || entry.op === op));
  }
  /** Every mutating query and every rpc (reads excluded). */
  mutations() { return this.log.filter(entry => entry.kind === "rpc" || entry.op !== "select"); }
  newId() { return `f0000000-0000-4000-8000-${String(this.nextId++).padStart(12, "0")}`; }

  from(table: string) { return new Builder(this, table); }

  rpc(name: string, args: Record<string, any> = {}) {
    this.log.push({ kind: "rpc", name, args: clone(args) });
    const handler = this.rpcHandlers.get(name);
    const builder = {
      abortSignal: () => builder,
      then: (onFulfilled: (value: Result) => unknown, onRejected?: (reason: unknown) => unknown) =>
        new Promise<Result>((resolve, reject) => {
          try {
            const response = typeof handler === "function" ? handler(args) : handler ?? {};
            resolve({ data: response.data ?? null, error: response.error ?? null, count: null });
          } catch (error) { reject(error); }
        }).then(onFulfilled, onRejected),
    };
    return builder;
  }
}

class Builder {
  private op: Op = "select";
  private filters: Filter[] = [];
  private payload: Row[] = [];
  private upsertOptions: { onConflict?: string; ignoreDuplicates?: boolean } = {};
  private returning = false;
  private selectOptions: { count?: string; head?: boolean } = {};
  private mode: "many" | "maybeSingle" | "single" = "many";
  private limitTo: number | null = null;
  private rangeTo: [number, number] | null = null;
  private orderBy: Array<{ column: string; ascending: boolean }> = [];

  constructor(private db: FakeSupabase, private table: string) {}

  select(_columns?: string, options: { count?: string; head?: boolean } = {}) {
    if (this.op === "select") this.selectOptions = options;
    else this.returning = true;
    return this;
  }
  insert(rows: Row | Row[]) { this.op = "insert"; this.payload = (Array.isArray(rows) ? rows : [rows]).map(clone); return this; }
  update(values: Row) { this.op = "update"; this.payload = [clone(values)]; return this; }
  upsert(rows: Row | Row[], options: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
    this.op = "upsert"; this.payload = (Array.isArray(rows) ? rows : [rows]).map(clone); this.upsertOptions = options; return this;
  }
  delete() { this.op = "delete"; return this; }

  eq(column: string, value: unknown) { this.filters.push(row => (nil(row[column]) ? null : row[column]) === (value ?? null)); return this; }
  neq(column: string, value: unknown) { this.filters.push(row => (nil(row[column]) ? null : row[column]) !== (value ?? null)); return this; }
  in(column: string, values: unknown[]) { this.filters.push(row => values.includes(row[column])); return this; }
  is(column: string, value: unknown) { this.filters.push(row => (nil(row[column]) ? null : row[column]) === value); return this; }
  not(column: string, operator: string, value: unknown) {
    if (operator !== "is") throw new Error(`fake supabase: unsupported not() operator ${operator}`);
    this.filters.push(row => (nil(row[column]) ? null : row[column]) !== value);
    return this;
  }
  gt(column: string, value: any) { this.filters.push(row => !nil(row[column]) && row[column] > value); return this; }
  gte(column: string, value: any) { this.filters.push(row => !nil(row[column]) && row[column] >= value); return this; }
  lt(column: string, value: any) { this.filters.push(row => !nil(row[column]) && row[column] < value); return this; }
  lte(column: string, value: any) { this.filters.push(row => !nil(row[column]) && row[column] <= value); return this; }
  order(column: string, options: { ascending?: boolean } = {}) { this.orderBy.push({ column, ascending: options.ascending ?? true }); return this; }
  limit(count: number) { this.limitTo = count; return this; }
  range(from: number, to: number) { this.rangeTo = [from, to]; return this; }
  abortSignal() { return this; }
  maybeSingle() { this.mode = "maybeSingle"; return this; }
  single() { this.mode = "single"; return this; }

  then(onFulfilled: (value: Result) => unknown, onRejected?: (reason: unknown) => unknown) {
    return new Promise<Result>((resolve, reject) => {
      try { resolve(this.run()); } catch (error) { reject(error); }
    }).then(onFulfilled, onRejected);
  }

  private matches() { return this.db.rows(this.table).filter(row => this.filters.every(filter => filter(row))); }

  private shape(rows: Row[], count: number | null = null): Result {
    let out = rows.map(clone);
    for (const { column, ascending } of [...this.orderBy].reverse()) {
      out = out.sort((a, b) => (a[column] === b[column] ? 0 : (a[column] < b[column] ? -1 : 1) * (ascending ? 1 : -1)));
    }
    if (this.rangeTo) out = out.slice(this.rangeTo[0], this.rangeTo[1] + 1);
    if (this.limitTo !== null) out = out.slice(0, this.limitTo);
    if (this.mode === "maybeSingle") return { data: out[0] ?? null, error: null, count };
    if (this.mode === "single") return out.length === 1 ? { data: out[0], error: null, count } : { data: null, error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" }, count };
    return { data: out, error: null, count };
  }

  private run(): Result {
    this.db.log.push({ kind: "query", table: this.table, op: this.op, payload: this.op === "select" ? undefined : clone(this.payload) });
    const failure = this.db.failQuery?.({ table: this.table, op: this.op });
    if (failure) return { data: null, error: failure, count: null };
    const table = this.db.rows(this.table);

    if (this.op === "select") {
      const rows = this.matches();
      if (this.selectOptions.head) return { data: null, error: null, count: rows.length };
      return this.shape(rows, this.selectOptions.count ? rows.length : null);
    }
    if (this.op === "update") {
      const rows = this.matches();
      for (const row of rows) Object.assign(row, clone(this.payload[0]));
      return this.returning ? this.shape(rows) : { data: null, error: null, count: null };
    }
    if (this.op === "delete") {
      const rows = this.matches();
      this.db.tables[this.table] = table.filter(row => !rows.includes(row));
      return this.returning ? this.shape(rows) : { data: null, error: null, count: null };
    }

    const affected: Row[] = [];
    const conflictColumns = this.op === "upsert" ? (this.upsertOptions.onConflict ?? "").split(",").map(column => column.trim()).filter(Boolean) : [];
    for (const incoming of this.payload) {
      const keys = conflictColumns.length ? conflictColumns : UNIQUE_KEYS[this.table] ?? [];
      const existing = keys.length ? table.find(row => keys.every(key => row[key] === incoming[key])) : undefined;
      if (existing) {
        if (this.op === "insert") return { data: null, error: { message: `duplicate key value violates unique constraint on ${this.table}`, code: "23505" }, count: null };
        if (this.upsertOptions.ignoreDuplicates) continue;
        Object.assign(existing, incoming);
        affected.push(existing);
        continue;
      }
      const row: Row = { id: this.db.newId(), ...incoming };
      table.push(row);
      affected.push(row);
    }
    return this.returning ? this.shape(affected) : { data: null, error: null, count: null };
  }
}
