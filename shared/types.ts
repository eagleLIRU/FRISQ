import type { ScanMode } from './constants.js';

export type CheckStatus = 'passed' | 'failed' | 'warning' | 'not_tested' | 'not_applicable';
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type Category = 'crawlability' | 'indexability' | 'structured_data' | 'content' | 'accessibility' | 'technical' | 'ai_readiness';
export type CheckScope = 'site' | 'page';
export type Confidence = 'confirmed' | 'heuristic';

export interface CheckDefinition {
  id: string;
  category: Category;
  title: string;
  /** 0 = informational (never scored). */
  weight: number;
  modes: readonly ScanMode[];
  scope: CheckScope;
  /** Severity when the check fails; a warning is one level lower. */
  severity: Severity;
  /** What is examined. */
  summary: string;
  /** Why it matters. */
  why: string;
  /** Recommended fix. */
  fix: string;
  /** How to verify the fix. */
  verify: string;
  confidence: Confidence;
  limitation?: string;
}

export interface CheckResult {
  id: string;
  status: CheckStatus;
  /** 0..1, null when the check is not scored (not_tested / not_applicable / informational). */
  credit: number | null;
  /** Effective severity for failed/warning results. */
  severity: Severity;
  /** Result-specific explanation in plain language. */
  explanation: string;
  /** Short technical evidence lines (already sanitised and length-bounded). */
  evidence: string[];
  /** Affected URLs (bounded) and the total count. */
  affected: string[];
  affectedCount: number;
  /** Number of pages (or 1 for site-wide checks) the verdict is based on. */
  examined: number;
  /** Why a check could not be run (not_tested / not_applicable). */
  reason?: string;
}

export interface CategoryScore {
  category: Category;
  label: string;
  score: number | null;
  /** Checks that contributed to the score. */
  scoredChecks: number;
  totalChecks: number;
  testedWeight: number;
  totalWeight: number;
}

export interface Scores {
  scoringVersion: string;
  overall: number | null;
  /** Share of applicable check weight that was actually tested (0..1). */
  coverage: number;
  insufficientEvidence: boolean;
  /** Check ids of critical failures that capped the overall score (see docs/SCORING.md). Empty when no cap applied. */
  cappedBy: string[];
  /** Overall score before the critical-failure ceiling was applied. */
  uncappedOverall: number | null;
  categories: CategoryScore[];
}

export interface StatusCounts {
  passed: number;
  failed: number;
  warning: number;
  notTested: number;
  notApplicable: number;
}

/** A failed/warning check shaped for the results workspace and the AI Fix Studio. */
export interface Finding {
  /** Stable key used for comparisons and selection: the check id. */
  id: string;
  title: string;
  category: Category;
  severity: Severity;
  status: 'failed' | 'warning';
  weight: number;
  description: string;
  evidence: string[];
  affected: string[];
  affectedCount: number;
  why: string;
  fix: string;
  verify: string;
  confidence: Confidence;
  limitation?: string;
}

export interface PageSummary {
  url: string;
  finalUrl: string;
  depth: number;
  status: number;
  ok: boolean;
  isHtml: boolean;
  bytes: number;
  elapsedMs: number;
  title: string | null;
  h1Count: number;
  words: number;
  internalLinks: number;
  issues: number;
  note?: string;
}

export type ScanStatus = 'queued' | 'running' | 'completed' | 'partial' | 'failed' | 'cancelled' | 'interrupted';
export const TERMINAL_STATUSES: readonly ScanStatus[] = ['completed', 'partial', 'failed', 'cancelled', 'interrupted'];
export const isTerminalStatus = (s: ScanStatus): boolean => TERMINAL_STATUSES.includes(s);

export interface ScanScope {
  pagesExamined: number;
  pagesDiscovered: number;
  maxPages: number;
  maxDepth: number;
  requestsUsed: number;
  maxRequests: number;
  linksChecked: number;
  /** Human-readable reasons the scan stopped before examining everything it could have. */
  limitsHit: string[];
  /** Plain-language scope statements ("Examined 12 of at least 40 discovered pages"). */
  notes: string[];
  robotsRespected: boolean;
}

export interface TechIndicator {
  name: string;
  evidence: string;
}

export interface SiteSummary {
  robots: { status: 'found' | 'missing' | 'unreachable' | 'invalid' | 'not_tested'; httpStatus: number | null; groups: number; sitemaps: string[]; invalidLines: number };
  sitemap: { status: 'found' | 'missing' | 'invalid' | 'not_tested'; url: string | null; urlCount: number; kind: string | null };
  llmsTxt: { status: 'found' | 'missing' | 'not_tested'; url: string | null };
  aiBots: Array<{ token: string; vendor: string; purpose: string; access: 'allowed' | 'blocked' | 'partial'; source: string }>;
  technologies: TechIndicator[];
}

export interface ScanReport {
  schema: 1;
  scanId: string;
  url: string;
  finalUrl: string | null;
  mode: ScanMode;
  status: ScanStatus;
  startedAt: number;
  completedAt: number;
  durationMs: number;
  scoringVersion: string;
  scores: Scores;
  counts: StatusCounts;
  checks: CheckResult[];
  findings: Finding[];
  pages: PageSummary[];
  scope: ScanScope;
  site: SiteSummary;
  limitations: string[];
}

export type EventStage = 'init' | 'validate' | 'connect' | 'robots' | 'sitemap' | 'llms' | 'crawl' | 'links' | 'analyse' | 'score' | 'report' | 'done';
export type EventStatus = 'info' | 'running' | 'ok' | 'warn' | 'error';

export interface ScanEvent {
  scanId: string;
  seq: number;
  ts: number;
  stage: EventStage;
  status: EventStatus;
  message: string;
  evidence?: Record<string, unknown>;
  /** 0..1 measured work-unit progress, or null when not applicable. */
  progress: number | null;
}

export interface ScanSummary {
  id: string;
  url: string;
  host: string;
  mode: ScanMode;
  status: ScanStatus;
  cancelRequested: boolean;
  scoringVersion: string;
  overallScore: number | null;
  baselineScanId: string | null;
  createdAt: number;
  startedAt: number | null;
  completedAt: number | null;
  progress: number;
  error: string | null;
  lastEventSeq: number;
  /** An active scan that has received no step for longer than the resume window; the next advance winds it down as interrupted. */
  stale: boolean;
}
