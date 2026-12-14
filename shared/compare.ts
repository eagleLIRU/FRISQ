import { comparableUrl } from './text.js';
import type { Category, CheckStatus, Finding, ScanReport, Severity } from './types.js';

/**
 * Compares two reports of the same website. Findings are matched by check id (stable across scans).
 * A finding is only called "resolved" when the later scan actually tested the check and it no longer fails;
 * if the later scan could not test it, it is reported as "unverified" rather than fixed.
 */

export interface ComparedFinding {
  id: string;
  title: string;
  category: Category;
  severity: Severity;
  status: 'failed' | 'warning';
  affectedCount: number;
}

export interface ChangedFinding {
  id: string;
  title: string;
  category: Category;
  before: { severity: Severity; status: 'failed' | 'warning'; affectedCount: number };
  after: { severity: Severity; status: 'failed' | 'warning'; affectedCount: number };
  direction: 'improved' | 'worsened';
}

export interface Comparison {
  /** Same website, same mode and same scoring version: overall and category scores can be compared. */
  scoresComparable: boolean;
  /** Same website and mode: findings can be compared. */
  findingsComparable: boolean;
  reason: string | null;
  baseline: { scanId: string; completedAt: number; overall: number | null };
  current: { scanId: string; completedAt: number; overall: number | null };
  scoreDelta: number | null;
  categories: Array<{ category: Category; label: string; before: number | null; after: number | null; delta: number | null }>;
  resolved: ComparedFinding[];
  new: ComparedFinding[];
  unchanged: ComparedFinding[];
  changed: ChangedFinding[];
  /** Findings in the baseline that the later scan could not test, so it cannot confirm they were fixed. */
  unverified: ComparedFinding[];
}

const SEV: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];
const rank = (s: Severity): number => SEV.indexOf(s);

const slim = (f: Finding): ComparedFinding => ({ id: f.id, title: f.title, category: f.category, severity: f.severity, status: f.status, affectedCount: f.affectedCount });

function hostKey(url: string): string {
  try {
    return comparableUrl(url).split('/')[0] ?? url;
  } catch {
    return url;
  }
}

export function compareReports(baseline: ScanReport, current: ScanReport): Comparison {
  const sameSite = hostKey(baseline.url) === hostKey(current.url);
  const sameMode = baseline.mode === current.mode;
  const sameVersion = baseline.scoringVersion === current.scoringVersion;
  let reason: string | null = null;
  if (!sameSite) reason = 'These scans are for different websites.';
  else if (!sameMode) reason = `These scans use different modes (${baseline.mode} vs ${current.mode}), so their checks and scores are not comparable.`;
  else if (!sameVersion) reason = `These scans use different scoring versions (${baseline.scoringVersion} vs ${current.scoringVersion}); findings are compared but scores are not.`;
  const findingsComparable = sameSite && sameMode;
  const scoresComparable = findingsComparable && sameVersion;

  const base = new Map(baseline.findings.filter((f) => f.severity !== 'info').map((f) => [f.id, f]));
  const cur = new Map(current.findings.filter((f) => f.severity !== 'info').map((f) => [f.id, f]));
  const curStatus = new Map<string, CheckStatus>(current.checks.map((c) => [c.id, c.status]));

  const out: Comparison = {
    scoresComparable,
    findingsComparable,
    reason,
    baseline: { scanId: baseline.scanId, completedAt: baseline.completedAt, overall: baseline.scores.overall },
    current: { scanId: current.scanId, completedAt: current.completedAt, overall: current.scores.overall },
    scoreDelta: scoresComparable && baseline.scores.overall !== null && current.scores.overall !== null ? current.scores.overall - baseline.scores.overall : null,
    categories: [],
    resolved: [],
    new: [],
    unchanged: [],
    changed: [],
    unverified: [],
  };

  if (scoresComparable) {
    const beforeBy = new Map(baseline.scores.categories.map((c) => [c.category, c]));
    out.categories = current.scores.categories.map((c) => {
      const before = beforeBy.get(c.category)?.score ?? null;
      return { category: c.category, label: c.label, before, after: c.score, delta: before !== null && c.score !== null ? c.score - before : null };
    });
  }
  if (!findingsComparable) return out;

  for (const [id, b] of base) {
    const c = cur.get(id);
    if (!c) {
      const st = curStatus.get(id);
      if (st === 'passed' || st === 'not_applicable') out.resolved.push(slim(b));
      else out.unverified.push(slim(b));
      continue;
    }
    if (c.severity === b.severity && c.status === b.status && c.affectedCount === b.affectedCount) out.unchanged.push(slim(c));
    else {
      const better = rank(c.severity) > rank(b.severity) || (c.severity === b.severity && (c.status === 'warning' && b.status === 'failed' || c.affectedCount < b.affectedCount));
      out.changed.push({
        id,
        title: c.title,
        category: c.category,
        before: { severity: b.severity, status: b.status, affectedCount: b.affectedCount },
        after: { severity: c.severity, status: c.status, affectedCount: c.affectedCount },
        direction: better ? 'improved' : 'worsened',
      });
    }
  }
  for (const [id, c] of cur) if (!base.has(id)) out.new.push(slim(c));
  const bySeverity = (a: { severity: Severity }, b: { severity: Severity }): number => rank(a.severity) - rank(b.severity);
  out.resolved.sort(bySeverity);
  out.new.sort(bySeverity);
  out.unchanged.sort(bySeverity);
  out.unverified.sort(bySeverity);
  return out;
}
