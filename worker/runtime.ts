import pg from 'pg';
import { createDb, type Db, type SqlExecutor } from './sql.js';
import type { Env } from './env.js';

// BIGINT columns hold millisecond timestamps and byte-sized counters, far below 2^53, so plain numbers are safe.
// COUNT(*) also returns int8; without this parser node-postgres would return strings.
pg.types.setTypeParser(pg.types.builtins.INT8, (v: string) => Number(v));

/** Adapts a node-postgres pool (or client) to the SqlExecutor interface. Transactions take a dedicated pooled client. */
export function pgExecutor(pool: pg.Pool): SqlExecutor {
  const wrap = (q: Pick<pg.Pool, 'query'>): SqlExecutor => ({
    async query(text, params) {
      const r = await q.query(text, params as unknown[]);
      return { rows: r.rows as Record<string, unknown>[], rowCount: r.rowCount ?? 0 };
    },
    async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const out = await fn(wrap(client));
        await client.query('commit');
        return out;
      } catch (e) {
        await client.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
  });
  return wrap(pool);
}

let pool: pg.Pool | undefined;

/**
 * Server-only database handle. DATABASE_URL must be the Supabase connection string (pooler or direct), kept in
 * server environment variables. It is never sent to the browser.
 * max: 1 keeps each serverless instance to a single connection; Supabase's pooler handles fan-out.
 */
export function getDb(url: string | undefined = process.env.DATABASE_URL): Db {
  if (!url) throw new Error('DATABASE_URL is not set');
  pool ??= new pg.Pool({
    connectionString: url,
    max: 1,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
    ssl: { rejectUnauthorized: true },
  });
  return createDb(pgExecutor(pool));
}

/** Builds the Worker environment from server environment variables (Vercel project settings or .env.local in development). */
export function envFromProcess(source: NodeJS.ProcessEnv = process.env): Env {
  return {
    DB: getDb(source.DATABASE_URL),
    IP_HASH_SALT: source.IP_HASH_SALT,
    DAILY_SCAN_LIMIT_GLOBAL: source.DAILY_SCAN_LIMIT_GLOBAL,
    DAILY_SCAN_LIMIT_OWNER: source.DAILY_SCAN_LIMIT_OWNER,
    DAILY_SCAN_LIMIT_IP: source.DAILY_SCAN_LIMIT_IP,
    MAX_CONCURRENT_PER_OWNER: source.MAX_CONCURRENT_PER_OWNER,
    SAME_HOST_COOLDOWN_SECONDS: source.SAME_HOST_COOLDOWN_SECONDS,
    DEV_ALLOW_ORIGINS: source.DEV_ALLOW_ORIGINS,
  };
}
