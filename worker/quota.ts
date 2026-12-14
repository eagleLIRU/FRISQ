import { guard } from './db.js';
import type { Quotas } from './env.js';
import { HttpError } from './http.js';
import type { Db, Statement } from './sql.js';

export const dayKey = (now: number): string => new Date(now).toISOString().slice(0, 10);

export function nextResetAt(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

export interface UsageScopes {
  global: string;
  owner: string;
  ip: string;
}

export const scopesFor = (ownerHash: string, ipHash: string): UsageScopes => ({ global: 'global', owner: `owner:${ownerHash.slice(0, 16)}`, ip: `ip:${ipHash}` });

export async function readUsage(db: Db, day: string, scopes: UsageScopes): Promise<{ global: number; owner: number; ip: number }> {
  const res = await guard(() =>
    db.prepare('SELECT scope, count FROM usage_counters WHERE day = ? AND scope IN (?, ?, ?)').bind(day, scopes.global, scopes.owner, scopes.ip).all<{ scope: string; count: number }>(),
  );
  const by = new Map(res.results.map((r) => [r.scope, r.count]));
  return { global: by.get(scopes.global) ?? 0, owner: by.get(scopes.owner) ?? 0, ip: by.get(scopes.ip) ?? 0 };
}

export function pruneOldUsage(db: Db, day: string): Statement {
  return db.prepare('DELETE FROM usage_counters WHERE day < ?').bind(day);
}

function quotaError(which: 'global' | 'owner' | 'ip', limits: Quotas, now: number): HttpError {
  const retryAfterSeconds = Math.max(1, Math.ceil((nextResetAt(now) - now) / 1000));
  const resets = new Date(nextResetAt(now)).toISOString().slice(11, 16);
  if (which === 'global') return new HttpError(429, 'global_daily_limit', `FRISQ has reached its shared daily scan limit (${limits.globalDaily}) to stay within free hosting quotas. Counters reset at ${resets} UTC.`, { retryAfterSeconds });
  if (which === 'owner') return new HttpError(429, 'daily_limit_reached', `You have used all ${limits.ownerDaily} scans for today. The limit resets at ${resets} UTC.`, { retryAfterSeconds });
  return new HttpError(429, 'ip_daily_limit', `This network has reached the daily limit of ${limits.ipDaily} scans. The limit resets at ${resets} UTC.`, { retryAfterSeconds });
}

const RESERVE_SQL = 'INSERT INTO usage_counters (day, scope, count) VALUES (?, ?, 1) ON CONFLICT (day, scope) DO UPDATE SET count = usage_counters.count + 1 WHERE usage_counters.count < ?';

/**
 * Atomically claims one scan from each daily counter. Each counter is incremented only while it is below its limit
 * (a single conditional upsert), so a burst of parallel requests cannot overshoot a limit the way read-then-increment would.
 * If any counter is exhausted, the ones already claimed are given back and a 429 is thrown.
 */
export async function reserveQuota(db: Db, day: string, scopes: UsageScopes, limits: Quotas, now: number): Promise<void> {
  const claims: Array<{ which: 'global' | 'owner' | 'ip'; scope: string; limit: number }> = [
    { which: 'global', scope: scopes.global, limit: limits.globalDaily },
    { which: 'owner', scope: scopes.owner, limit: limits.ownerDaily },
    { which: 'ip', scope: scopes.ip, limit: limits.ipDaily },
  ];
  const zero = claims.find((c) => c.limit <= 0);
  if (zero) throw quotaError(zero.which, limits, now);
  const results = await guard(() => db.batch(claims.map((c) => db.prepare(RESERVE_SQL).bind(day, c.scope, c.limit))));
  const failed = claims.filter((_, i) => (results[i]?.meta.changes ?? 0) === 0);
  if (failed.length === 0) return;
  const granted = claims.filter((c) => !failed.includes(c));
  if (granted.length > 0) await releaseQuota(db, day, granted.map((c) => c.scope)).catch(() => undefined);
  throw quotaError((failed[0] as (typeof claims)[number]).which, limits, now);
}

/** Gives back claims made by reserveQuota (used when the scan could not be created after all). */
export async function releaseQuota(db: Db, day: string, scopes: string[]): Promise<void> {
  await guard(() => db.batch(scopes.map((s) => db.prepare('UPDATE usage_counters SET count = count - 1 WHERE day = ? AND scope = ? AND count > 0').bind(day, s))));
}
