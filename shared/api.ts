import type { Comparison } from './compare.js';
import type { ScanMode } from './constants.js';
import type { ScanEvent, ScanReport, ScanSummary } from './types.js';

/** Request/response shapes shared by the Worker and the web client. */

export interface ApiErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

export interface NextTask {
  stage: string;
  label: string;
}

export interface CreateScanResponse {
  scan: ScanSummary;
}

export interface ScanResponse {
  scan: ScanSummary;
  next: NextTask | null;
}

export interface AdvanceResponse extends ScanResponse {
  events: ScanEvent[];
  /** True when another request currently holds the scan's lease; retry shortly. */
  busy: boolean;
}

export interface EventsResponse {
  scan: ScanSummary;
  events: ScanEvent[];
}

export interface ReportResponse {
  scan: ScanSummary;
  report: ScanReport | null;
}

export interface ListScansResponse {
  scans: ScanSummary[];
  retentionDays: number;
  maxScans: number;
}

export interface QuotaStatus {
  scansToday: number;
  dailyLimit: number;
  remaining: number;
  globalRemaining: number;
  /** UTC time when counters reset. */
  resetsAt: number;
}

export interface ConfigResponse {
  scoringVersion: string;
  modes: Record<ScanMode, { maxPages: number; maxDepth: number; maxRequests: number; maxDurationSeconds: number; maxLinkChecks: number }>;
  quota: QuotaStatus;
  retentionDays: number;
  maxScansPerWorkspace: number;
  maxConcurrent: number;
  /** Exact origins from DEV_ALLOW_ORIGINS (always empty in production). Lets the UI mirror server-side URL validation. */
  devAllowOrigins: string[];
}

export interface CompareResponse {
  baseline: ScanSummary;
  current: ScanSummary;
  comparison: Comparison;
}
