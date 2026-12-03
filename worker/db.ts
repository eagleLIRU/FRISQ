import type { ScanMode } from '../shared/constants';
import { STORAGE_LIMITS } from '../shared/constants';
import type { ScanEvent, ScanStatus, ScanSummary } from '../shared/types';
import { HttpError } from './http';

export interface ScanRow {
  id: string;
  owner_hash: string;
  url: string;
  host: string;
  mode: ScanMode;
  status: ScanStatus;
  config_json: string;
  checkpoint_json: string | null;
  result_json: string | null;
  scoring_version: string;
  overall_score: number | null;
  baseline_scan_id: string | null;
  version: number;
  lease_until: number;
  cancel_requested: number;
  event_seq: number;
  progress_done: number;
  progress_total: number;
  /** Consecutive step attempts that never finished (see migrations/0002). */
  attempts: number;
  error: string | null;
  created_at: number;
  updated_at: number;
  started_at: number | null;
  completed_at: number | null;
}

export interface EventRow {
  scan_id: string;
  seq: number;
  ts: number;
  stage: ScanEvent['stage'];
  status: ScanEvent['status'];
  message: string;
  evidence_json: string | null;
  progress: number | null;
}

export const ACTIVE: readonly ScanStatus[] = ['queued', 'running'];
export const isActive = (s: ScanStatus): boolean => ACTIVE.includes(s);

/** Wraps D1 failures so callers get a clear, recoverable 503 instead of a crash. */
export async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof HttpError) throw e;
    const msg = e instanceof Error ? e.message : String(e);
    console.error('D1 error', msg.slice(0, 200));
    throw new HttpError(503, 'storage_unavailable', 'FRISQ could not reach its database right now (it may have hit a free-tier limit). Please try again later.');
  }
}

export function toSummary(row: ScanRow, now: number = Date.now()): ScanSummary {
  return {
    id: row.id,
    url: row.url,
    host: row.host,
    mode: row.mode,
    status: row.status,
    cancelRequested: row.cancel_requested === 1,
    scoringVersion: row.scoring_version,
    overallScore: row.overall_score,
    baselineScanId: row.baseline_scan_id,
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    progress: row.progress_total > 0 ? Math.min(1, row.progress_done / row.progress_total) : 0,
    error: row.error,
    lastEventSeq: row.event_seq,
    stale: isActive(row.status) && now - row.updated_at > STORAGE_LIMITS.resumeWindowMs,
  };
}

export function toEvent(row: EventRow): ScanEvent {
  const e: ScanEvent = { scanId: row.scan_id, seq: row.seq, ts: row.ts, stage: row.stage, status: row.status, message: row.message, progress: row.progress };
  if (row.evidence_json) {
    try {
      e.evidence = JSON.parse(row.evidence_json) as Record<string, unknown>;
    } catch {
      /* evidence is best-effort */
    }
  }
  return e;
}

export function getOwnedScan(db: D1Database, id: string, ownerHash: string): Promise<ScanRow | null> {
  return guard(() => db.prepare('SELECT * FROM scans WHERE id = ? AND owner_hash = ?').bind(id, ownerHash).first<ScanRow>());
}

const SUMMARY_COLUMNS =
  'id, owner_hash, url, host, mode, status, config_json, NULL AS checkpoint_json, NULL AS result_json, scoring_version, overall_score, baseline_scan_id, version, lease_until, cancel_requested, event_seq, progress_done, progress_total, attempts, error, created_at, updated_at, started_at, completed_at';

export async function listScanRows(db: D1Database, ownerHash: string, limit: number): Promise<ScanRow[]> {
  const res = await guard(() => db.prepare(`SELECT ${SUMMARY_COLUMNS} FROM scans WHERE owner_hash = ? ORDER BY created_at DESC LIMIT ?`).bind(ownerHash, limit).all<ScanRow>());
  return res.results;
}

export async function getEventRows(db: D1Database, scanId: string, after: number, limit = 300): Promise<EventRow[]> {
  const res = await guard(() => db.prepare('SELECT * FROM scan_events WHERE scan_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?').bind(scanId, after, limit).all<EventRow>());
  return res.results;
}

/** Inserts events in multi-row statements (8 bound params per row, 100-param limit) to save D1 queries. */
export function insertEventStatements(db: D1Database, events: ScanEvent[]): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  const PER = 12;
  for (let i = 0; i < events.length; i += PER) {
    const chunk = events.slice(i, i + PER);
    const sql = `INSERT INTO scan_events (scan_id, seq, ts, stage, status, message, evidence_json, progress) VALUES ${chunk.map(() => '(?,?,?,?,?,?,?,?)').join(',')}`;
    const params = chunk.flatMap((e) => [e.scanId, e.seq, e.ts, e.stage, e.status, e.message, e.evidence ? JSON.stringify(e.evidence) : null, e.progress]);
    out.push(db.prepare(sql).bind(...params));
  }
  return out;
}

/**
 * Atomically takes the scan's processing lease. Succeeds only if nobody holds a live lease AND the row is still at the
 * version the caller read (so a stale reader can never run a step on an outdated checkpoint).
 */
export async function acquireLease(db: D1Database, id: string, version: number, now: number, leaseMs: number): Promise<boolean> {
  const res = await guard(() =>
    db
      .prepare(
        `UPDATE scans SET lease_until = ?, version = version + 1, updated_at = updated_at,
           attempts = attempts + 1,
           status = CASE WHEN status = 'queued' THEN 'running' ELSE status END,
           started_at = COALESCE(started_at, ?)
         WHERE id = ? AND version = ? AND lease_until <= ? AND status IN ('queued','running')`,
      )
      .bind(now + leaseMs, now, id, version, now)
      .run(),
  );
  return (res.meta.changes ?? 0) > 0;
}

/** Releases the lease only if we still hold it (the version we got at acquisition), never someone else's. */
export async function releaseLease(db: D1Database, id: string, heldVersion: number): Promise<void> {
  await guard(() => db.prepare('UPDATE scans SET lease_until = 0 WHERE id = ? AND version = ?').bind(id, heldVersion).run());
}

export interface StepPersist {
  id: string;
  status: ScanStatus;
  checkpointJson: string | null;
  resultJson: string | null;
  overallScore: number | null;
  progress: number;
  eventSeq: number;
  now: number;
  terminal: boolean;
  error: string | null;
  events: ScanEvent[];
}

export async function persistStep(db: D1Database, p: StepPersist): Promise<void> {
  const stmts = insertEventStatements(db, p.events);
  stmts.push(
    db
      .prepare(
        `UPDATE scans SET status = ?, checkpoint_json = ?, result_json = COALESCE(?, result_json), overall_score = COALESCE(?, overall_score),
           progress_done = ?, progress_total = 1000, event_seq = ?, lease_until = 0, attempts = 0, version = version + 1, updated_at = ?,
           completed_at = CASE WHEN ? = 1 THEN ? ELSE completed_at END, error = COALESCE(?, error),
           cancel_requested = CASE WHEN ? = 1 THEN 0 ELSE cancel_requested END
         WHERE id = ?`,
      )
      .bind(p.status, p.checkpointJson, p.resultJson, p.overallScore, Math.round(p.progress * 1000), p.eventSeq, p.now, p.terminal ? 1 : 0, p.now, p.error, p.terminal ? 1 : 0, p.id),
  );
  await guard(() => db.batch(stmts));
}

export async function deleteScansByIds(db: D1Database, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < ids.length; i += 40) {
    const chunk = ids.slice(i, i + 40);
    const marks = chunk.map(() => '?').join(',');
    stmts.push(db.prepare(`DELETE FROM scan_events WHERE scan_id IN (${marks})`).bind(...chunk));
    stmts.push(db.prepare(`DELETE FROM scans WHERE id IN (${marks})`).bind(...chunk));
  }
  await guard(() => db.batch(stmts));
}

/** Retention: expire old scans and evict the oldest beyond the per-workspace cap. Bounded work per call. */
export async function applyRetention(db: D1Database, ownerHash: string, now: number): Promise<number> {
  const cutoff = now - STORAGE_LIMITS.retentionDays * 24 * 3600 * 1000;
  const expired = await guard(() => db.prepare('SELECT id FROM scans WHERE created_at < ? LIMIT 25').bind(cutoff).all<{ id: string }>());
  // Keep room for the scan about to be created and for scans still running; evict the oldest finished ones beyond that.
  const active = await guard(() => db.prepare("SELECT COUNT(*) AS n FROM scans WHERE owner_hash = ? AND status IN ('queued','running')").bind(ownerHash).first<{ n: number }>());
  const keepFinished = Math.max(0, STORAGE_LIMITS.maxScansPerOwner - 1 - (active?.n ?? 0));
  const over = await guard(() =>
    db
      .prepare("SELECT id FROM scans WHERE owner_hash = ? AND status NOT IN ('queued','running') ORDER BY created_at DESC LIMIT 25 OFFSET ?")
      .bind(ownerHash, keepFinished)
      .all<{ id: string }>(),
  );
  const ids = [...new Set([...expired.results, ...over.results].map((r) => r.id))];
  await deleteScansByIds(db, ids);
  return ids.length;
}
