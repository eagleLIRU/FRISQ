import { HTTP_LIMITS, MODE_LIMITS, SCORING_VERSION } from '../../shared/constants.js';
import { buildFindings, countStatuses, scoreResults } from '../../shared/scoring.js';
import { cleanText, formatBytes, plural } from '../../shared/text.js';
import type { CheckResult, PageSummary, ScanReport, ScanScope, ScanStatus, SiteSummary } from '../../shared/types.js';
import type { StepCtx } from './context.js';
import { detectTechnologies } from './digest.js';
import { countChecks, evaluateChecks } from './checks/index.js';
import type { Checkpoint } from './types.js';

function pageSummaries(cp: Checkpoint, pageIssues: Record<string, number>): PageSummary[] {
  return cp.pages.map((p) => {
    const s: PageSummary = {
      url: p.url,
      finalUrl: p.finalUrl,
      depth: p.depth,
      status: p.status,
      ok: p.ok,
      isHtml: p.isHtml,
      bytes: p.bytes,
      elapsedMs: p.elapsedMs,
      title: p.facts?.title ?? null,
      h1Count: p.facts?.h1Count ?? 0,
      words: p.facts?.text.words ?? 0,
      internalLinks: p.internalLinks,
      issues: pageIssues[p.finalUrl] ?? 0,
    };
    if (p.error) s.note = `${p.error.code}: ${p.error.message}`;
    else if (p.ok === false) s.note = `HTTP ${p.status}`;
    else if (!p.isHtml) s.note = `Not HTML (${p.contentType || 'unknown'})`;
    else if (p.truncated) s.note = 'HTML truncated at 1 MB';
    else if (p.facts?.htmlTruncated) s.note = `Only the first part of the HTML (up to ${formatBytes(HTTP_LIMITS.maxParseBytes)}) was analysed`;
    return s;
  });
}

function siteSummary(cp: Checkpoint): SiteSummary {
  const r = cp.site.robots;
  const sm = cp.site.sitemap;
  return {
    robots: { status: r.status, httpStatus: r.httpStatus, groups: r.groupCount, sitemaps: r.sitemaps.slice(0, 5), invalidLines: r.invalidLines },
    sitemap: { status: sm.status, url: sm.url, urlCount: sm.urlCount, kind: sm.kind },
    llmsTxt: { status: cp.site.llms.status, url: cp.site.llms.url },
    aiBots: r.aiBots.map((b) => ({ token: b.token, vendor: b.vendor, purpose: b.purpose, access: b.access, source: b.source })),
    technologies: detectTechnologies(cp.pages),
  };
}

function limitations(cp: Checkpoint, scope: ScanScope): string[] {
  const out = [
    'FRISQ fetches HTML over HTTP and does not execute JavaScript. Content that only appears after client-side rendering is not seen, and checks that depend on it are marked untested or heuristic.',
    'The start URL is fetched once because you requested the scan; any additional page is crawled only if robots.txt allows it.',
    'Response time is a single measurement from one Cloudflare edge location, not a real-user performance metric.',
    `Scores use scoring version ${SCORING_VERSION} and are comparable only between scans of the same mode.`,
  ];
  if (cp.mode === 'quick') out.unshift('A Quick Scan inspects only the start page and site-level files (robots.txt, sitemap). It does not represent the whole site.');
  else if (scope.pagesDiscovered > scope.pagesExamined) out.unshift(`Only ${scope.pagesExamined} of at least ${scope.pagesDiscovered} discovered pages were examined (limit ${scope.maxPages}). Results describe those pages, not necessarily the whole site.`);
  else out.unshift(`All ${plural(scope.pagesExamined, 'page')} reachable within the crawl limits were examined; this is not a guarantee that the site has no other pages.`);
  if (cp.mode === 'ai') out.push('AI-readiness is a technical assessment of crawlability and content structure. It does not measure or predict whether ChatGPT, Claude, Gemini, Perplexity or any other product will recommend or cite this site.');
  return out;
}

/** Checks evaluated per `analyse` step: keeps each Workers invocation well inside the free plan's 10 ms CPU budget. */
export const ANALYSE_CHUNK = 12;

/** Evaluates the next slice of checks and stores the results in the checkpoint (smaller slices when a step is being retried). */
export function taskAnalyse(c: StepCtx): void {
  const { cp } = c;
  const total = countChecks(cp.mode);
  const chunk = c.level >= 2 ? 1 : c.level === 1 ? Math.ceil(ANALYSE_CHUNK / 3) : ANALYSE_CHUNK;
  const prev = cp.analysis ?? { results: [], pageIssues: {}, next: 0 };
  if (prev.next === 0) c.emit('analyse', 'running', `Evaluating ${total} checks across ${plural(cp.pages.filter((p) => p.facts).length, 'page')}…`);
  const part = evaluateChecks({ mode: cp.mode, scanId: cp.scanId, startUrl: cp.startUrl, site: cp.site, pages: cp.pages, linkChecks: cp.linkChecks }, { from: prev.next, count: chunk });
  const pageIssues = { ...prev.pageIssues };
  for (const [u, n] of Object.entries(part.pageIssues)) pageIssues[u] = (pageIssues[u] ?? 0) + n;
  const next = prev.next + chunk;
  cp.analysis = { results: [...prev.results, ...part.results], pageIssues, next };
  if (next >= total) cp.plan = cp.plan.filter((t) => t !== 'analyse');
}

export function buildReport(cp: Checkpoint, status: ScanStatus, now: number, evaluated?: { results: CheckResult[]; pageIssues: Record<string, number> }): ScanReport {
  const limits = MODE_LIMITS[cp.mode];
  const { results, pageIssues } = evaluated ?? evaluateChecks({ mode: cp.mode, scanId: cp.scanId, startUrl: cp.startUrl, site: cp.site, pages: cp.pages, linkChecks: cp.linkChecks });
  const scores = scoreResults(cp.mode, results);
  const examined = cp.pages.filter((p) => p.facts !== null).length;
  const attempted = cp.pages.length;
  const scope: ScanScope = {
    pagesExamined: examined,
    pagesDiscovered: Math.max(attempted, cp.seen.length),
    maxPages: limits.maxPages,
    maxDepth: limits.maxDepth,
    requestsUsed: cp.counters.requests,
    maxRequests: limits.maxRequests,
    linksChecked: cp.linkChecks.length,
    limitsHit: [...cp.limitsHit],
    notes: [...cp.notes],
    robotsRespected: true,
  };
  if (cp.mode !== 'quick') scope.notes.unshift(`Examined ${plural(examined, 'HTML page')} out of ${plural(attempted, 'page')} requested (crawl depth ≤ ${limits.maxDepth}, page limit ${limits.maxPages}).`);
  const oversized = cp.pages.filter((p) => p.facts?.htmlTruncated).length;
  if (oversized > 0) scope.notes.push(`${plural(oversized, 'page')} had more HTML than the ${formatBytes(HTTP_LIMITS.maxParseBytes)} analysis limit, so only the first part was analysed; counts of links, images or headings further down the page may be incomplete.`);
  if (cp.robotsBlocked.length) scope.notes.push(`${plural(cp.robotsBlocked.length, 'URL')} skipped because robots.txt disallows WebDocBot (e.g. ${cp.robotsBlocked.slice(0, 3).join(', ')}).`);
  const start = cp.pages.find((p) => p.via === 'start');
  return {
    schema: 1,
    scanId: cp.scanId,
    url: cp.startUrl,
    finalUrl: start && !start.error ? start.finalUrl : null,
    mode: cp.mode,
    status,
    startedAt: cp.startedAt ?? now,
    completedAt: now,
    durationMs: cp.counters.activeMs,
    scoringVersion: scores.scoringVersion,
    scores,
    counts: countStatuses(results),
    checks: results,
    findings: buildFindings(results),
    pages: pageSummaries(cp, pageIssues),
    scope,
    site: siteSummary(cp),
    limitations: limitations(cp, scope),
  };
}

/** The final task: evaluate checks, score, emit the closing events, and return the report. */
export function finalizeScan(c: StepCtx): { report: ScanReport | null; status: ScanStatus } {
  const { cp } = c;
  const status: ScanStatus = cp.stopReason ?? (cp.site.startError ? 'failed' : cp.limitsHit.length ? 'partial' : 'completed');
  if (cp.stopReason && cp.pages.length === 0) return { report: null, status };
  // The chunked analyse task normally has everything; fall back to a one-shot evaluation if it was skipped.
  const evaluated = cp.analysis && cp.analysis.next >= countChecks(cp.mode) ? cp.analysis : evaluateChecks({ mode: cp.mode, scanId: cp.scanId, startUrl: cp.startUrl, site: cp.site, pages: cp.pages, linkChecks: cp.linkChecks });
  const report = buildReport(cp, status, c.deps.now(), evaluated);
  const k = report.counts;
  c.emit('analyse', 'ok', `Checks evaluated — ${k.passed} passed · ${k.failed} failed · ${k.warning} warnings · ${k.notTested} not tested${k.notApplicable ? ` · ${k.notApplicable} not applicable` : ''}`, { counts: k });
  for (const f of report.findings.filter((x) => x.severity !== 'info').slice(0, 12)) {
    const where = f.affectedCount > 1 ? ` — ${plural(f.affectedCount, 'page')}` : f.affected[0] ? ` — ${cleanText(new URL(f.affected[0]).pathname || '/', 60)}` : '';
    c.emit('analyse', f.status === 'failed' && (f.severity === 'critical' || f.severity === 'high') ? 'error' : 'warn', `[${f.severity.toUpperCase()}] ${f.title}${where}`, {
      id: f.id, severity: f.severity, status: f.status, evidence: f.evidence.slice(0, 3), affected: f.affected.slice(0, 4),
    });
  }
  c.emit('score', 'running', 'Calculating scores…');
  const s = report.scores;
  if (s.overall === null) {
    c.emit('score', 'warn', `Not enough evidence for an overall score (${Math.round(s.coverage * 100)}% of applicable checks could be tested)`, { coverage: s.coverage, categories: s.categories });
  } else {
    c.emit('score', 'ok', `Overall score ${s.overall}/100 · ${Math.round(s.coverage * 100)}% of applicable checks tested${s.cappedBy.length ? ` · capped at ${s.overall} by a critical failure` : ''}`, {
      overall: s.overall, uncapped: s.uncappedOverall, coverage: s.coverage, cappedBy: s.cappedBy,
      categories: Object.fromEntries(s.categories.map((x) => [x.label, x.score])),
    });
  }
  c.emit('report', 'ok', 'Report generated and saved', { findings: report.findings.length, pages: report.pages.length });
  return { report, status };
}
