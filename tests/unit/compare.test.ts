import { describe, expect, it } from 'vitest';
import { checksForMode, getCheck } from '../../shared/checks';
import { compareReports } from '../../shared/compare';
import { buildFindings, countStatuses, creditFor, effectiveSeverity, scoreResults } from '../../shared/scoring';
import type { CheckResult, CheckStatus, ScanReport } from '../../shared/types';

function r(id: string, status: CheckStatus, affectedCount = 1): CheckResult {
  const def = getCheck(id)!;
  const bad = status === 'failed' || status === 'warning';
  return { id, status, credit: creditFor(status), severity: bad ? effectiveSeverity(def.severity, status as 'failed' | 'warning') : 'info', explanation: id, evidence: [], affected: [], affectedCount, examined: 1 };
}

/** Adds every other check for the mode as passed so there is enough evidence for a score. */
function fill(partial: CheckResult[], mode: 'quick' | 'deep' | 'ai' = 'quick'): CheckResult[] {
  const have = new Set(partial.map((x) => x.id));
  return [...partial, ...checksForMode(mode).filter((c) => !have.has(c.id)).map((c) => r(c.id, 'passed'))];
}

function report(over: Partial<ScanReport> & { results: CheckResult[] }): ScanReport {
  const { results: partial, ...rest } = over;
  const results = fill(partial, rest.mode ?? 'quick');
  const mode = rest.mode ?? 'quick';
  return {
    schema: 1, scanId: 'a', url: 'https://example.com/', finalUrl: 'https://example.com/', mode, status: 'completed', startedAt: 1, completedAt: 2, durationMs: 1, scoringVersion: '1.0.0',
    scores: scoreResults(mode, results), counts: countStatuses(results), checks: results, findings: buildFindings(results), pages: [],
    scope: { pagesExamined: 1, pagesDiscovered: 1, maxPages: 1, maxDepth: 0, requestsUsed: 1, maxRequests: 24, linksChecked: 0, limitsHit: [], notes: [], robotsRespected: true },
    site: { robots: { status: 'found', httpStatus: 200, groups: 1, sitemaps: [], invalidLines: 0 }, sitemap: { status: 'found', url: null, urlCount: 0, kind: null }, llmsTxt: { status: 'not_tested', url: null }, aiBots: [], technologies: [] },
    limitations: [], ...rest,
  };
}

const base = [r('idx.title', 'failed'), r('idx.description', 'failed'), r('content.h1', 'warning'), r('crawl.sitemap', 'warning'), r('sd.present', 'passed'), r('crawl.reachable', 'passed')];

describe('compareReports', () => {
  it('classifies resolved, new, unchanged and changed findings and computes score deltas', () => {
    const after = [r('idx.title', 'passed'), r('idx.description', 'failed'), r('content.h1', 'warning'), r('crawl.sitemap', 'passed'), r('sd.present', 'failed'), r('crawl.reachable', 'passed')];
    const a = report({ scanId: 'a', results: base });
    const b = report({ scanId: 'b', completedAt: 5, results: after });
    const c = compareReports(a, b);
    expect(c.scoresComparable).toBe(true);
    expect(c.resolved.map((x) => x.id).sort()).toEqual(['crawl.sitemap', 'idx.title']);
    expect(c.new.map((x) => x.id)).toEqual(['sd.present']);
    expect(c.unchanged.map((x) => x.id).sort()).toEqual(['content.h1', 'idx.description']);
    expect(c.changed).toHaveLength(0);
    expect(c.scoreDelta).toBe(b.scores.overall! - a.scores.overall!);
    expect(c.categories.length).toBeGreaterThan(0);
  });

  it('detects improvement and regression within a persisting finding', () => {
    const a = report({ results: [r('idx.title', 'failed', 5), r('idx.description', 'warning', 1), r('crawl.reachable', 'passed')] });
    const b = report({ results: [r('idx.title', 'failed', 2), r('idx.description', 'failed', 1), r('crawl.reachable', 'passed')] });
    const c = compareReports(a, b);
    const title = c.changed.find((x) => x.id === 'idx.title');
    const desc = c.changed.find((x) => x.id === 'idx.description');
    expect(title?.direction).toBe('improved');
    expect(desc?.direction).toBe('worsened');
  });

  it('does not call a finding resolved when the later scan could not test it', () => {
    const a = report({ results: base });
    const after = base.map((x) => (x.id === 'idx.title' ? r('idx.title', 'not_tested') : x));
    const c = compareReports(a, report({ results: after }));
    expect(c.resolved.map((x) => x.id)).not.toContain('idx.title');
    expect(c.unverified.map((x) => x.id)).toContain('idx.title');
  });

  it('refuses to compare scores across modes, versions or sites', () => {
    const a = report({ results: base });
    const otherMode = report({ mode: 'deep', results: base });
    expect(compareReports(a, otherMode)).toMatchObject({ scoresComparable: false, findingsComparable: false });
    expect(compareReports(a, otherMode).reason).toMatch(/different modes/);
    const otherVersion = report({ scoringVersion: '2.0.0', results: base });
    const v = compareReports(a, otherVersion);
    expect(v).toMatchObject({ scoresComparable: false, findingsComparable: true, scoreDelta: null });
    const otherSite = report({ url: 'https://other.org/', results: base });
    expect(compareReports(a, otherSite).reason).toMatch(/different websites/);
  });

  it('treats www and apex as the same site', () => {
    const a = report({ results: base });
    const b = report({ url: 'https://www.example.com/', results: base });
    expect(compareReports(a, b).findingsComparable).toBe(true);
  });
});
