import type { AdvanceResponse, ConfigResponse, EventsResponse, ListScansResponse, NextTask, ReportResponse, ScanResponse } from '../shared/api.js';
import { HTTP_LIMITS, MODE_LIMITS, SCORING_VERSION, STEP_LIMITS, STORAGE_LIMITS, type ScanMode } from '../shared/constants.js';
import type { ScanEvent, ScanReport, ScanStatus, ScanSummary } from '../shared/types.js';
import type { EngineDeps } from './engine/context.js';
import { createDohResolver } from './security/dns.js';
import { createPinnedFetch } from './security/pinned-fetch.js';
import { buildReport } from './engine/finalize.js';
import { createCheckpoint, describeNext, requestStop, runStep } from './engine/engine.js';
import type { Checkpoint, EngineEvent } from './engine/types.js';
import { validateTargetUrl } from './security/url.js';
import {
  acquireLease, applyRetention, deleteScansByIds, getEventRows, getOwnedScan, guard, insertEventStatements, isActive, listScanRows, persistStep, releaseLease, toEvent, toSummary,
  type ScanRow,
} from './db.js';
import { parseAllowOrigins, quotasFrom, type Env } from './env.js';
import { HttpError } from './http.js';
import { dayKey, nextResetAt, pruneOldUsage, readUsage, releaseQuota, reserveQuota, scopesFor } from './quota.js';

export interface Caller {
  ownerHash: string;
  ipHash: string;
}

export function engineDeps(env: Env): EngineDeps {
  const allowOrigins = parseAllowOrigins(env);
  return {
    // Target sites: connections are pinned to addresses checked at connect time (closes the DNS-rebinding window).
    fetch: createPinnedFetch({ allowOrigins }),
    // The DoH pre-check stays as a first, independent gate; its own endpoint is fixed, so plain fetch is fine there.
    makeResolver: (budget) => createDohResolver({ fetch: (i, init) => fetch(i, init), budget }),
    allowOrigins,
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
}

const notFound = (): HttpError => new HttpError(404, 'not_found', 'That scan was not found in this workspace.');

function nextFor(row: ScanRow, cp: Checkpoint | null): NextTask | null {
  if (!isActive(row.status)) return null;
  const n = describeNext(cp ?? createCheckpoint(row.id, row.mode, row.url, row.host));
  return n ? { stage: n.stage, label: n.label } : null;
}

function parseCheckpoint(row: ScanRow): Checkpoint | null {
  if (!row.checkpoint_json) return null;
  try {
    return JSON.parse(row.checkpoint_json) as Checkpoint;
  } catch {
    return null;
  }
}

/** Keeps terminal and high-signal events when a scan approaches the per-scan event cap. */
function fitEvents(events: EngineEvent[], used: number): EngineEvent[] {
  const room = Math.max(3, STORAGE_LIMITS.maxEventsPerScan - used);
  if (events.length <= room) return events;
  const important = events.filter((e) => e.status !== 'info' && e.status !== 'running');
  const pick = important.length <= room ? important : important.slice(important.length - room);
  return pick.length > 0 ? pick : events.slice(-room);
}

function toScanEvents(scanId: string, startSeq: number, events: EngineEvent[], progress: number): ScanEvent[] {
  const fitted = fitEvents(events, startSeq);
  return fitted.map((e, i) => ({ scanId, seq: startSeq + i + 1, ts: e.ts, stage: e.stage, status: e.status, message: e.message, ...(e.evidence ? { evidence: e.evidence } : {}), progress }));
}

/** Serialises a report, shedding bulk evidence if it would not fit a database row. */
export function serializeReport(report: ScanReport): string {
  let json = JSON.stringify(report);
  if (json.length <= STORAGE_LIMITS.maxResultBytes) return json;
  const slim: ScanReport = {
    ...report,
    pages: report.pages.slice(0, 40),
    checks: report.checks.map((c) => ({ ...c, evidence: c.evidence.slice(0, 3), affected: c.affected.slice(0, 5) })),
    findings: report.findings.map((f) => ({ ...f, evidence: f.evidence.slice(0, 3), affected: f.affected.slice(0, 5) })),
  };
  slim.limitations = [...slim.limitations, 'Some evidence was trimmed to fit storage limits.'];
  json = JSON.stringify(slim);
  return json.length <= STORAGE_LIMITS.maxResultBytes ? json : JSON.stringify({ ...slim, pages: [], checks: slim.checks.map((c) => ({ ...c, evidence: [], affected: [] })), findings: [] });
}

// ─────────────────────────────── queries ───────────────────────────────

export async function listScans(env: Env, caller: Caller): Promise<ListScansResponse> {
  const rows = await listScanRows(env.DB, caller.ownerHash, STORAGE_LIMITS.maxScansPerOwner);
  return { scans: rows.map(toSummary), retentionDays: STORAGE_LIMITS.retentionDays, maxScans: STORAGE_LIMITS.maxScansPerOwner };
}

export async function getConfig(env: Env, caller: Caller, now = Date.now()): Promise<ConfigResponse> {
  const q = quotasFrom(env);
  const usage = await readUsage(env.DB, dayKey(now), scopesFor(caller.ownerHash, caller.ipHash));
  const remaining = Math.max(0, Math.min(q.ownerDaily - usage.owner, q.ipDaily - usage.ip, q.globalDaily - usage.global));
  const modes = Object.fromEntries(
    (Object.keys(MODE_LIMITS) as ScanMode[]).map((m) => [m, { maxPages: MODE_LIMITS[m].maxPages, maxDepth: MODE_LIMITS[m].maxDepth, maxRequests: MODE_LIMITS[m].maxRequests, maxDurationSeconds: MODE_LIMITS[m].maxDurationMs / 1000, maxLinkChecks: MODE_LIMITS[m].maxLinkChecks }]),
  ) as ConfigResponse['modes'];
  return {
    scoringVersion: SCORING_VERSION,
    modes,
    quota: { scansToday: usage.owner, dailyLimit: q.ownerDaily, remaining, globalRemaining: Math.max(0, q.globalDaily - usage.global), resetsAt: nextResetAt(now) },
    retentionDays: STORAGE_LIMITS.retentionDays,
    maxScansPerWorkspace: STORAGE_LIMITS.maxScansPerOwner,
    maxConcurrent: q.maxConcurrentPerOwner,
    devAllowOrigins: parseAllowOrigins(env),
  };
}

export async function createScan(env: Env, caller: Caller, input: { url: string; mode: ScanMode; baselineScanId?: string | undefined }, now = Date.now()): Promise<ScanSummary> {
  const v = validateTargetUrl(input.url, { allowOrigins: parseAllowOrigins(env) });
  if (!v.ok) throw new HttpError(400, v.code, v.message);
  // hostname plus port: identical to the hostname in production (only ports 80/443 are allowed).
  const siteHost = v.url.host.toLowerCase();

  if (input.baselineScanId) {
    const base = await getOwnedScan(env.DB, input.baselineScanId, caller.ownerHash);
    if (!base) throw new HttpError(404, 'baseline_not_found', 'The scan you want to verify against was not found in this workspace.');
  }

  const q = quotasFrom(env);
  const day = dayKey(now);
  const scopes = scopesFor(caller.ownerHash, caller.ipHash);

  const cooldownFrom = now - q.sameHostCooldownMs;
  const recent = await guard(() => env.DB.prepare('SELECT COUNT(*) AS n FROM scans WHERE owner_hash = ? AND host = ? AND created_at > ?').bind(caller.ownerHash, siteHost, cooldownFrom).first<{ n: number }>());
  if ((recent?.n ?? 0) > 0) {
    throw new HttpError(429, 'cooldown', `A scan of ${siteHost} was just started. Please wait a few seconds before starting another.`, { retryAfterSeconds: Math.max(1, Math.ceil(q.sameHostCooldownMs / 1000)) });
  }
  const running = await guard(() =>
    env.DB.prepare("SELECT COUNT(*) AS n FROM scans WHERE owner_hash = ? AND status IN ('queued','running') AND updated_at > ?").bind(caller.ownerHash, now - 5 * 60 * 1000).first<{ n: number }>(),
  );
  if ((running?.n ?? 0) >= q.maxConcurrentPerOwner) {
    throw new HttpError(429, 'too_many_active', `You already have ${running?.n} scans running. Wait for one to finish or cancel it first.`, { retryAfterSeconds: 10 });
  }

  // Claim today's quota atomically (parallel requests cannot overshoot), then create the scan; undo the claim on failure.
  await reserveQuota(env.DB, day, scopes, q, now);
  try {
    await applyRetention(env.DB, caller.ownerHash, now);
  } catch (e) {
    await releaseQuota(env.DB, day, [scopes.global, scopes.owner, scopes.ip]).catch(() => undefined);
    throw e;
  }

  const id = crypto.randomUUID();
  const lim = MODE_LIMITS[input.mode];
  const config = JSON.stringify({ mode: input.mode, limits: lim, http: { timeoutMs: HTTP_LIMITS.timeoutMs, maxRedirects: HTTP_LIMITS.maxRedirects, maxHtmlBytes: HTTP_LIMITS.maxHtmlBytes, concurrency: HTTP_LIMITS.concurrency }, scoringVersion: SCORING_VERSION });
  const queued: ScanEvent = { scanId: id, seq: 1, ts: now, stage: 'init', status: 'info', message: `Scan queued: ${v.normalized}`, progress: 0 };
  try {
    await guard(() =>
    env.DB.batch([
      env.DB
        .prepare('INSERT INTO scans (id, owner_hash, url, host, mode, status, config_json, scoring_version, baseline_scan_id, event_seq, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(id, caller.ownerHash, v.normalized, siteHost, input.mode, 'queued', config, SCORING_VERSION, input.baselineScanId ?? null, 1, now, now),
      ...insertEventStatements(env.DB, [queued]),
      pruneOldUsage(env.DB, new Date(now - 2 * 24 * 3600 * 1000).toISOString().slice(0, 10)),
    ]),
    );
  } catch (e) {
    await releaseQuota(env.DB, day, [scopes.global, scopes.owner, scopes.ip]).catch(() => undefined);
    throw e;
  }
  const row = await getOwnedScan(env.DB, id, caller.ownerHash);
  if (!row) throw new HttpError(503, 'storage_unavailable', 'The scan could not be saved. Please try again.');
  return toSummary(row, now);
}

// ─────────────────────────── early exits ───────────────────────────

/** A scan that never ran a step has nothing to analyse, so it can be cancelled instantly. */
async function cancelUnstarted(env: Env, row: ScanRow, now: number): Promise<void> {
  if (!(await acquireLease(env.DB, row.id, row.version, now, STEP_LIMITS.leaseMs))) return;
  const events = toScanEvents(row.id, row.event_seq, [{ ts: now, stage: 'done', status: 'warn', message: 'Scan cancelled before it started', evidence: { reason: 'cancelled' } }], 0);
  await persistStep(env.DB, { id: row.id, status: 'cancelled', checkpointJson: null, resultJson: null, overallScore: null, progress: 0, eventSeq: row.event_seq + events.length, now, terminal: true, error: null, events });
}

// ─────────────────────────────── operations ───────────────────────────────

async function load(env: Env, caller: Caller, id: string): Promise<ScanRow> {
  const row = await getOwnedScan(env.DB, id, caller.ownerHash);
  if (!row) throw notFound();
  return row;
}

export async function getScan(env: Env, caller: Caller, id: string, now = Date.now()): Promise<ScanResponse> {
  const row = await load(env, caller, id);
  return { scan: toSummary(row, now), next: nextFor(row, parseCheckpoint(row)) };
}

export async function getEvents(env: Env, caller: Caller, id: string, after: number, now = Date.now()): Promise<EventsResponse> {
  const row = await load(env, caller, id);
  const rows = await getEventRows(env.DB, id, after);
  return { scan: toSummary(row, now), events: rows.map(toEvent) };
}

export async function getReport(env: Env, caller: Caller, id: string, now = Date.now()): Promise<ReportResponse> {
  const row = await load(env, caller, id);
  let report: ScanReport | null = null;
  if (row.result_json) {
    try {
      report = JSON.parse(row.result_json) as ScanReport;
    } catch {
      report = null;
    }
  }
  return { scan: toSummary(row, now), report };
}

/**
 * Records a cancellation request. The scan only becomes "cancelled" once the backend has finished winding it down:
 * its remaining bounded analyse/finalize steps run (driven by the client's normal advance calls) and save a partial report.
 */
export async function cancelScan(env: Env, caller: Caller, id: string, now = Date.now()): Promise<ScanResponse> {
  const row = await getOwnedScan(env.DB, id, caller.ownerHash);
  if (!row) throw notFound();
  if (!isActive(row.status)) return { scan: toSummary(row, now), next: null };
  await guard(() => env.DB.prepare("UPDATE scans SET cancel_requested = 1 WHERE id = ? AND status IN ('queued','running')").bind(id).run());
  let fresh = (await getOwnedScan(env.DB, id, caller.ownerHash)) ?? row;
  if (isActive(fresh.status) && fresh.lease_until <= now) {
    if (!fresh.checkpoint_json) {
      await cancelUnstarted(env, fresh, now);
    } else if (await acquireLease(env.DB, id, fresh.version, now, STEP_LIMITS.leaseMs)) {
      const cp = parseCheckpoint(fresh);
      if (cp) {
        requestStop(cp, 'cancelled');
        const progress = fresh.progress_total > 0 ? fresh.progress_done / fresh.progress_total : 0;
        const events = toScanEvents(id, fresh.event_seq, [{ ts: now, stage: 'report', status: 'info', message: 'Cancellation acknowledged by the backend. Finishing up and saving partial results…' }], progress);
        await persistStep(env.DB, { id, status: 'running', checkpointJson: JSON.stringify(cp), resultJson: null, overallScore: null, progress, eventSeq: fresh.event_seq + events.length, now, terminal: false, error: null, events });
      } else {
        await releaseLease(env.DB, id, fresh.version + 1);
      }
    }
    fresh = (await getOwnedScan(env.DB, id, caller.ownerHash)) ?? fresh;
  }
  return { scan: toSummary(fresh, now), next: nextFor(fresh, parseCheckpoint(fresh)) };
}

export async function advanceScan(env: Env, caller: Caller, id: string, after: number, now = Date.now()): Promise<AdvanceResponse> {
  const row = await getOwnedScan(env.DB, id, caller.ownerHash);
  if (!row) throw notFound();

  const respondIdle = async (r: ScanRow, busy: boolean): Promise<AdvanceResponse> => {
    const rows = after < r.event_seq ? await getEventRows(env.DB, id, after) : [];
    return { scan: toSummary(r, now), next: nextFor(r, busy || isActive(r.status) ? parseCheckpoint(r) : null), events: rows.map(toEvent), busy };
  };

  if (!isActive(row.status)) return respondIdle(row, false);
  if (!(await acquireLease(env.DB, id, row.version, now, STEP_LIMITS.leaseMs))) {
    const latest = (await getOwnedScan(env.DB, id, caller.ownerHash)) ?? row;
    return respondIdle(latest, true);
  }

  const cp = parseCheckpoint(row) ?? createCheckpoint(row.id, row.mode, row.url, row.host);
  // A pending cancel request, or a scan nobody has touched for too long, is wound down by the normal bounded steps.
  if (row.cancel_requested === 1) requestStop(cp, 'cancelled');
  else if (now - row.updated_at > STORAGE_LIMITS.resumeWindowMs) requestStop(cp, 'interrupted');
  const deps = engineDeps(env);
  let status: ScanStatus = 'running';
  let terminal = false;
  let report: ScanReport | null = null;
  let engineEvents: EngineEvent[];
  let progress: number;
  let nextCp: Checkpoint | null = cp;
  let error: string | null = null;
  try {
    const step = await runStep(cp, deps, { attempts: row.attempts });
    engineEvents = step.events;
    progress = step.progress;
    if (step.done && step.status) {
      terminal = true;
      status = step.status;
      report = step.report;
      nextCp = null;
      if (step.status === 'failed') error = cp.failure ?? 'The website could not be scanned.';
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('Scan step crashed', id, msg.slice(0, 200));
    terminal = true;
    status = 'failed';
    nextCp = null;
    error = 'The scan stopped because of an internal error.';
    progress = row.progress_total > 0 ? row.progress_done / row.progress_total : 0;
    try {
      if (cp.pages.length > 0) report = buildReport(cp, 'failed', now);
    } catch {
      report = null;
    }
    engineEvents = [{ ts: Date.now(), stage: 'done', status: 'error', message: 'The scan stopped because of an internal error. Any evidence collected so far was kept.', evidence: { error: msg.slice(0, 120) } }];
  }

  const events = toScanEvents(row.id, row.event_seq, engineEvents, progress);
  try {
    await persistStep(env.DB, {
      id,
      status: terminal ? status : 'running',
      checkpointJson: nextCp ? JSON.stringify(nextCp) : null,
      resultJson: report ? serializeReport(report) : null,
      overallScore: report?.scores.overall ?? null,
      progress,
      eventSeq: row.event_seq + events.length,
      now: Date.now(),
      terminal,
      error,
      events,
    });
  } catch (e) {
    await releaseLease(env.DB, id, row.version + 1).catch(() => undefined);
    throw e;
  }

  const saved = (await getOwnedScan(env.DB, id, caller.ownerHash)) ?? row;
  const gap = after < row.event_seq ? (await getEventRows(env.DB, id, after, 200)).filter((r) => r.seq <= row.event_seq).map(toEvent) : [];
  return { scan: toSummary(saved, Date.now()), next: nextFor(saved, nextCp), events: [...gap, ...events], busy: false };
}

export async function deleteScan(env: Env, caller: Caller, id: string): Promise<void> {
  const row = await getOwnedScan(env.DB, id, caller.ownerHash);
  if (!row) throw notFound();
  if (isActive(row.status) && row.lease_until > Date.now()) throw new HttpError(409, 'scan_busy', 'This scan is still running. Cancel it first.');
  await deleteScansByIds(env.DB, [id]);
}

export async function deleteAllScans(env: Env, caller: Caller): Promise<number> {
  const rows = await listScanRows(env.DB, caller.ownerHash, 500);
  const ids = rows.filter((r) => !isActive(r.status) || r.lease_until <= Date.now()).map((r) => r.id);
  await deleteScansByIds(env.DB, ids);
  return ids.length;
}

