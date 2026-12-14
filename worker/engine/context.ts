import { HTTP_LIMITS, MODE_LIMITS, STEP_LIMITS, type ModeLimits } from '../../shared/constants.js';
import type { EventStage, EventStatus } from '../../shared/types.js';
import { comparableUrl } from '../../shared/text.js';
import { RequestBudget, SafeFetchError, safeFetch, type Resolver, type SafeFetchDeps, type SafeFetchOptions, type SafeFetchResult } from '../security/safe-fetch.js';
import type { Checkpoint, EngineEvent, ProbeResult } from './types.js';

/** Everything the engine needs from its environment. Injected so the engine is testable and runtime-agnostic. */
export interface EngineDeps {
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  /** Builds a DNS resolver whose lookups are charged to the step's request budget. */
  makeResolver: (budget: RequestBudget) => Resolver;
  /** Exact origins allowed even if private (DEV_ALLOW_ORIGINS; empty in production). */
  allowOrigins: readonly string[];
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

export interface StepCtx {
  cp: Checkpoint;
  deps: EngineDeps;
  safe: SafeFetchDeps;
  budget: RequestBudget;
  limits: ModeLimits;
  /**
   * 0 = normal. 1+ means the previous attempt at this step never finished (a platform limit, a crash or a lost lease), so
   * the engine does less work per step; 2 skips the page or task that keeps failing; 3 stops the scan.
   */
  level: number;
  /** Wall-clock time after which no new request is started in this step (keeps the step inside its lease). */
  deadline: number;
  events: EngineEvent[];
  emit: (stage: EventStage, status: EventStatus, message: string, evidence?: Record<string, unknown>) => void;
}

export function makeStepCtx(cp: Checkpoint, deps: EngineDeps, level = 0): StepCtx {
  const limits = MODE_LIMITS[cp.mode];
  const budget = new RequestBudget(Math.min(STEP_LIMITS.maxExternalRequests, Math.max(0, limits.maxRequests - cp.counters.requests)));
  const events: EngineEvent[] = [];
  return {
    cp,
    deps,
    budget,
    limits,
    level,
    deadline: deps.now() + STEP_LIMITS.maxStepWallMs,
    events,
    safe: { fetch: deps.fetch, resolver: deps.makeResolver(budget), allowOrigins: deps.allowOrigins, budget, hostChecks: new Map() },
    emit: (stage, status, message, evidence) => {
      const e: EngineEvent = { ts: deps.now(), stage, status, message };
      if (evidence) e.evidence = evidence;
      events.push(e);
    },
  };
}

export type FetchOutcome = { ok: true; res: SafeFetchResult } | { ok: false; error: SafeFetchError };

/** safeFetch that converts expected network/safety failures into a value instead of throwing. */
export async function tryFetch(c: StepCtx, url: string, opts: SafeFetchOptions = {}): Promise<FetchOutcome> {
  try {
    return { ok: true, res: await safeFetch(url, { timeoutMs: HTTP_LIMITS.timeoutMs, ...opts }, c.safe) };
  } catch (e) {
    if (e instanceof SafeFetchError) return { ok: false, error: e };
    throw e;
  }
}

/** Dedupe key for crawl queues: scheme-, www-, hash- and trailing-slash-insensitive, query-sensitive. */
export function urlKey(url: string): string {
  try {
    const u = new URL(url);
    return comparableUrl(url) + u.search;
  } catch {
    return url;
  }
}

/** How much of a page's HTML is analysed in this step (smaller while a step is being retried after a platform-limit failure). */
export const parseCap = (c: StepCtx): number => (c.level >= 1 ? HTTP_LIMITS.lightParseBytes : HTTP_LIMITS.maxParseBytes);

const PROBE_TIMEOUT_MS = 5_000;

export async function probe(c: StepCtx, url: string): Promise<ProbeResult> {
  let out = await tryFetch(c, url, { method: 'HEAD', accept: '*/*', timeoutMs: PROBE_TIMEOUT_MS });
  if (out.ok && out.res.status >= 400 && out.res.status !== 404 && out.res.status !== 410) {
    // Some servers reject HEAD (405/501) or WAFs treat it differently; retry once with a body-less GET.
    const retry = await tryFetch(c, url, { method: 'GET', skipBody: true, accept: '*/*', timeoutMs: PROBE_TIMEOUT_MS });
    if (retry.ok) out = retry;
  }
  if (out.ok === false) return { url, status: 0, finalUrl: url, hops: out.error.hops.length, error: out.error.code };
  const x = out.res.headers['x-robots-tag'] ?? '';
  return { url, status: out.res.status, finalUrl: out.res.finalUrl, hops: out.res.hops.length, ...(/noindex|none/i.test(x) ? { noindexHeader: true } : {}) };
}

export function siteUrl(cp: Checkpoint, path: string): string {
  const base = cp.pages.find((p) => p.via === 'start')?.finalUrl ?? cp.startUrl;
  return new URL(path, base).href;
}

export const fixedMs = (n: number): string => (n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(1)} s`);

/**
 * Runs `fn` over items with bounded concurrency, staggering starts by the politeness interval. No new item is started once
 * the step deadline has passed; those come back as `undefined` and must be retried by the caller in a later step.
 */
export async function pool<T, R>(c: StepCtx, items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<Array<R | undefined>> {
  const results: Array<R | undefined> = new Array<R | undefined>(items.length).fill(undefined);
  let next = 0;
  const worker = async (wid: number): Promise<void> => {
    if (wid > 0) await c.deps.sleep(HTTP_LIMITS.minRequestIntervalMs * wid);
    for (;;) {
      if (c.deps.now() > c.deadline) return;
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, (_, w) => worker(w)));
  return results;
}
