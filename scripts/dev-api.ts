import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, PreviewServer, ViteDevServer } from 'vite';
import type { Env } from '../worker/env';
import { createDb, type SqlExecutor } from '../worker/sql';
import worker from '../worker/index';
import { envFromProcess } from '../worker/runtime';

const MAX_BODY_BYTES = 64 * 1024;

interface PgLiteLike {
  query<T>(text: string, params?: unknown[]): Promise<{ rows: T[]; affectedRows?: number }>;
  exec(sql: string): Promise<unknown>;
  transaction<T>(fn: (tx: PgLiteLike) => Promise<T>): Promise<T>;
}

function pgliteExecutor(pg: PgLiteLike): SqlExecutor {
  const wrap = (q: PgLiteLike): SqlExecutor => ({
    async query(text, params) {
      const r = await q.query<Record<string, unknown>>(text, params);
      return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
    },
    transaction: (fn) => q.transaction((tx) => fn(wrap(tx))),
  });
  return wrap(pg);
}

/** Environment for development and preview. Reads .env.local when present. Never shipped to the browser. */
async function localEnv(root: string): Promise<Env> {
  const file = join(root, '.env.local');
  if (existsSync(file)) process.loadEnvFile(file);
  if (process.env.FRISQ_DEV_DB !== 'pglite') return envFromProcess();

  // Offline database for development and end-to-end tests: real PostgreSQL semantics, in memory, no paid service.
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = new PGlite() as unknown as PgLiteLike;
  await pg.exec('create role anon nologin; create role authenticated nologin;');
  const dir = join(root, 'supabase', 'migrations');
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    await pg.exec(readFileSync(join(dir, name), 'utf8'));
  }
  return { ...envFromProcess({ ...process.env, DATABASE_URL: 'pglite' }), DB: createDb(pgliteExecutor(pg)) };
}

async function toRequest(req: IncomingMessage, origin: string): Promise<Request> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += (chunk as Buffer).length;
    if (total > MAX_BODY_BYTES) throw Object.assign(new Error('body too large'), { tooLarge: true });
    chunks.push(chunk as Buffer);
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined || k === 'host' || k === 'content-length') continue;
    headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  }
  // Mirrors what Vercel sets in production, so the per-address quota behaves the same in development.
  headers.set('x-vercel-forwarded-for', req.socket.remoteAddress ?? '127.0.0.1');
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && chunks.length > 0;
  return new Request(new URL(req.url ?? '/', origin), { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined });
}

async function serve(root: string, origin: string, req: IncomingMessage, res: ServerResponse, env: { value?: Promise<Env> }): Promise<void> {
  try {
    env.value ??= localEnv(root);
    const request = await toRequest(req, origin);
    const response = await worker.fetch(request, await env.value);
    res.statusCode = response.status;
    response.headers.forEach((v, k) => res.setHeader(k, v));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (e) {
    const tooLarge = (e as { tooLarge?: boolean }).tooLarge === true;
    res.statusCode = tooLarge ? 413 : 503;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.end(JSON.stringify({ error: { code: tooLarge ? 'payload_too_large' : 'storage_unavailable', message: tooLarge ? 'Request body is too large.' : 'FRISQ is not connected to its database. Set DATABASE_URL in .env.local.' } }));
  }
}

/**
 * Serves /api/* from the same worker/index.ts handler that the Vercel Function uses, under `vite` and `vite preview`.
 * The local Python bridge (/api/local/*) is handled by localBridge() and is not touched here.
 */
/** Applies the header rules from vercel.json to static responses, as Vercel does, so previews match production. */
function vercelHeaderRules(root: string): Array<{ test: RegExp; headers: Array<[string, string]> }> {
  const file = join(root, 'vercel.json');
  if (!existsSync(file)) return [];
  const config = JSON.parse(readFileSync(file, 'utf8')) as { headers?: Array<{ source: string; headers: Array<{ key: string; value: string }> }> };
  return (config.headers ?? []).map((rule) => ({
    test: new RegExp(`^${rule.source.replace(/\(\.\*\)/g, '.*')}$`),
    headers: rule.headers.map((h) => [h.key, h.value] as [string, string]),
  }));
}

export function devApi(): Plugin {
  let root = process.cwd();
  let rules: Array<{ test: RegExp; headers: Array<[string, string]> }> = [];
  return {
    name: 'frisq-dev-api',
    apply: 'serve',
    configResolved(config) {
      root = config.root;
      rules = vercelHeaderRules(root);
    },
    configureServer(server: ViteDevServer) {
      const env = {};
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/api/') || req.url.startsWith('/api/local/')) return next();
        void serve(root, `http://127.0.0.1:${server.config.server.port ?? 5173}`, req, res, env);
      });
    },
    configurePreviewServer(server: PreviewServer) {
      const env = {};
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith('/api/')) {
          if (req.url.startsWith('/api/local/')) return next();
          void serve(root, `http://127.0.0.1:${server.config.preview.port ?? 4173}`, req, res, env);
          return;
        }
        for (const rule of rules) {
          if (rule.test.test(req.url ?? '/')) for (const [k, v] of rule.headers) res.setHeader(k, v);
        }
        next();
      });
    },
  };
}
