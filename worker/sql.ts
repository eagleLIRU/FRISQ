/**
 * A small D1-style statement API over a SQL executor (PostgreSQL in production, PGlite in tests).
 * It keeps the scan logic's SQL intact: `?` placeholders are converted to `$1, $2, …`, and `batch()` runs in one transaction,
 * as D1's batch did.
 */

export interface SqlResult {
  rows: Record<string, unknown>[];
  rowCount: number;
}

export interface SqlExecutor {
  query(text: string, params: unknown[]): Promise<SqlResult>;
  /** Runs fn inside one transaction. Commits when fn resolves, rolls back when it throws. */
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
}

export interface Statement {
  readonly text: string;
  readonly params: readonly unknown[];
  bind(...values: unknown[]): Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}

export interface BatchResult {
  results: Record<string, unknown>[];
  meta: { changes: number };
}

export interface Db {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<BatchResult[]>;
}

/** Converts `?` placeholders (outside single-quoted SQL strings) to PostgreSQL `$n` placeholders. */
export function toPositional(sql: string): string {
  let n = 0;
  let quoted = false;
  let out = '';
  for (const ch of sql) {
    if (ch === "'") quoted = !quoted;
    if (ch === '?' && !quoted) out += `$${++n}`;
    else out += ch;
  }
  return out;
}

export function createDb(exec: SqlExecutor): Db {
  const make = (sql: string, params: readonly unknown[]): Statement => {
    const text = toPositional(sql);
    const run = () => exec.query(text, [...params]);
    return {
      text,
      params,
      bind: (...values: unknown[]) => make(sql, values),
      first: async <T>() => ((await run()).rows[0] as T | undefined) ?? null,
      all: async <T>() => ({ results: (await run()).rows as T[] }),
      run: async () => ({ meta: { changes: (await run()).rowCount } }),
    };
  };

  return {
    prepare: (sql: string) => make(sql, []),
    batch: (statements: Statement[]) =>
      exec.transaction(async (tx) => {
        const out: BatchResult[] = [];
        for (const s of statements) {
          const r = await tx.query(s.text, [...s.params]);
          out.push({ results: r.rows, meta: { changes: r.rowCount } });
        }
        return out;
      }),
  };
}
