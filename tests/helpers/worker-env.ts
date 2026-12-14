import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type { Env } from '../../worker/env';
import { createDb, type SqlExecutor } from '../../worker/sql';
import worker from '../../worker/index';

export interface TestEnv {
  env: Env;
  dispose: () => Promise<void>;
}

type Q = Pick<PGlite, 'query' | 'transaction'>;

function pgliteExecutor(pg: PGlite): SqlExecutor {
  const wrap = (q: Q): SqlExecutor => ({
    async query(text, params) {
      const r = await q.query<Record<string, unknown>>(text, params as unknown[]);
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    },
    transaction: (fn) => q.transaction((tx) => fn(wrap(tx as unknown as Q))),
  });
  return wrap(pg);
}

/**
 * Real PostgreSQL semantics (PGlite, in memory) with the project's Supabase migrations applied. Roles anon and authenticated
 * are created so the migration's REVOKE statements run as they do on Supabase. State is per test environment.
 */
export async function makeEnv(extra: Partial<Env> = {}): Promise<TestEnv> {
  const pg = new PGlite();
  await pg.exec('create role anon nologin; create role authenticated nologin;');
  const dir = join(process.cwd(), 'supabase', 'migrations');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    await pg.exec(readFileSync(join(dir, file), 'utf8'));
  }
  return { env: { DB: createDb(pgliteExecutor(pg)), ...extra } as Env, dispose: () => pg.close() };
}

export const newKey = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Buffer.from(bytes).toString('base64url');
};

export interface CallOpts {
  key?: string | null;
  body?: unknown;
  headers?: Record<string, string>;
}

export async function call(env: Env, method: string, path: string, opts: CallOpts = {}): Promise<{ status: number; body: any; headers: Headers }> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.key !== null && opts.key !== undefined) headers.authorization = `Bearer ${opts.key}`;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const res = await worker.fetch(new Request(`https://webdoc.test${path}`, { method, headers, ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}) }), env);
  const text = await res.text();
  const body = ((): unknown => {
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      return text;
    }
  })();
  return { status: res.status, body, headers: res.headers };
}

/** Drives advance() until the scan reaches a terminal state, like the browser does. */
export async function driveToEnd(env: Env, key: string, id: string, maxCalls = 400): Promise<{ scan: any; events: any[]; calls: number }> {
  const events: any[] = [];
  let after = 0;
  for (let calls = 1; calls <= maxCalls; calls++) {
    const r = await call(env, 'POST', `/api/scans/${id}/advance?after=${after}`, { key });
    if (r.status !== 200) throw new Error(`advance failed ${r.status}: ${JSON.stringify(r.body)}`);
    for (const e of r.body.events as any[]) {
      events.push(e);
      after = Math.max(after, e.seq);
    }
    if (!['queued', 'running'].includes(r.body.scan.status)) return { scan: r.body.scan, events, calls };
    if (r.body.busy) await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error('scan did not finish');
}
