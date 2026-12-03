import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import type { Env } from '../../worker/env';
import worker from '../../worker/index';

export interface TestEnv {
  env: Env;
  dispose: () => Promise<void>;
}

/** Real local D1 (Miniflare/SQLite) with the project's migrations applied; state is in-memory per test file. */
export async function makeEnv(extra: Partial<Env> = {}): Promise<TestEnv> {
  const proxy = await getPlatformProxy<Env>({ configPath: join(process.cwd(), 'wrangler.jsonc'), persist: false });
  const dir = join(process.cwd(), 'migrations');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(dir, file), 'utf8')
      .split('\n')
      .filter((l) => !l.trim().startsWith('--'))
      .join('\n');
    for (const stmt of sql.split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean)) {
      await proxy.env.DB.prepare(stmt).run();
    }
  }
  return { env: { ...proxy.env, ...extra } as Env, dispose: () => proxy.dispose() };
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
