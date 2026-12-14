import { DEFAULT_QUOTAS, STORAGE_LIMITS } from '../shared/constants.js';
import type { Db } from './sql.js';

export interface Env {
  /** Server-side database handle (PostgreSQL via Supabase). See worker/runtime.ts. */
  DB: Db;
  DAILY_SCAN_LIMIT_GLOBAL?: string;
  DAILY_SCAN_LIMIT_OWNER?: string;
  DAILY_SCAN_LIMIT_IP?: string;
  MAX_CONCURRENT_PER_OWNER?: string;
  /** Optional secret (`wrangler secret put IP_HASH_SALT`) mixed into the daily network-address hash used for quotas. */
  IP_HASH_SALT?: string;
  /** Minimum seconds between two scans of the same host by one workspace (default 15). */
  SAME_HOST_COOLDOWN_SECONDS?: string;
  /** Development/test only: comma-separated exact origins the scanner may reach even if private. Never set in production. */
  DEV_ALLOW_ORIGINS?: string;
}

export function parseAllowOrigins(env: Pick<Env, 'DEV_ALLOW_ORIGINS'>): string[] {
  return (env.DEV_ALLOW_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\/[^/\s]+$/.test(s));
}

const num = (v: string | undefined, d: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : d;
};

export interface Quotas {
  globalDaily: number;
  ownerDaily: number;
  ipDaily: number;
  maxConcurrentPerOwner: number;
  sameHostCooldownMs: number;
}

export function quotasFrom(env: Env): Quotas {
  return {
    globalDaily: num(env.DAILY_SCAN_LIMIT_GLOBAL, DEFAULT_QUOTAS.globalDaily),
    ownerDaily: num(env.DAILY_SCAN_LIMIT_OWNER, DEFAULT_QUOTAS.ownerDaily),
    ipDaily: num(env.DAILY_SCAN_LIMIT_IP, DEFAULT_QUOTAS.ipDaily),
    maxConcurrentPerOwner: num(env.MAX_CONCURRENT_PER_OWNER, DEFAULT_QUOTAS.maxConcurrentPerOwner),
    sameHostCooldownMs: num(env.SAME_HOST_COOLDOWN_SECONDS, STORAGE_LIMITS.sameHostCooldownMs / 1000) * 1000,
  };
}
