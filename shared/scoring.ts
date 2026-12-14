import { CATEGORY_LABELS, CATEGORY_WEIGHTS, categoriesForMode, checksForMode, getCheck } from './checks.js';
import { SCORING_VERSION, type ScanMode } from './constants.js';
import type { CategoryScore, CheckResult, CheckStatus, Finding, Scores, Severity, StatusCounts } from './types.js';

/**
 * Deterministic, transparent scoring (version 1.0.0). See docs/SCORING.md.
 *
 *  credit:   passed = 1, warning = 0.5, failed = 0, not_tested / not_applicable = excluded
 *  category: Σ(weight × credit) / Σ(weight)  over *scored* checks   → 0–100
 *  overall:  weighted mean of category scores (per-mode category weights), only categories with evidence
 *  coverage: scored weight / applicable weight; below MIN_COVERAGE the overall score is withheld
 *  ceiling:  a failed critical check caps the overall score at CRITICAL_CEILING
 */

export const MIN_COVERAGE = 0.5;
export const CRITICAL_CEILING = 69;

export function creditFor(status: CheckStatus): number | null {
  switch (status) {
    case 'passed':
      return 1;
    case 'warning':
      return 0.5;
    case 'failed':
      return 0;
    default:
      return null;
  }
}

const SEVERITY_ORDER: readonly Severity[] = ['critical', 'high', 'medium', 'low', 'info'];
export const severityRank = (s: Severity): number => SEVERITY_ORDER.indexOf(s);

/** A warning is one severity level below the check's failure severity (never below low; info stays info). */
export function effectiveSeverity(base: Severity, status: 'failed' | 'warning'): Severity {
  if (status === 'failed' || base === 'info' || base === 'low') return base;
  return SEVERITY_ORDER[severityRank(base) + 1] as Severity;
}

export function countStatuses(results: readonly CheckResult[]): StatusCounts {
  const c: StatusCounts = { passed: 0, failed: 0, warning: 0, notTested: 0, notApplicable: 0 };
  for (const r of results) {
    if (r.status === 'passed') c.passed++;
    else if (r.status === 'failed') c.failed++;
    else if (r.status === 'warning') c.warning++;
    else if (r.status === 'not_tested') c.notTested++;
    else c.notApplicable++;
  }
  return c;
}

export function scoreResults(mode: ScanMode, results: readonly CheckResult[]): Scores {
  const byId = new Map(results.map((r) => [r.id, r]));
  const defs = checksForMode(mode);
  const catWeights = CATEGORY_WEIGHTS[mode];

  const categories: CategoryScore[] = [];
  let scoredWeightAll = 0;
  let applicableWeightAll = 0;
  const cappedBy: string[] = [];

  for (const category of categoriesForMode(mode)) {
    let earned = 0;
    let testedWeight = 0;
    let totalWeight = 0;
    let scoredChecks = 0;
    let totalChecks = 0;
    for (const def of defs.filter((d) => d.category === category)) {
      const r = byId.get(def.id);
      const status: CheckStatus = r?.status ?? 'not_tested';
      totalChecks++;
      if (def.weight <= 0 || status === 'not_applicable') continue;
      totalWeight += def.weight;
      const credit = r?.credit ?? creditFor(status);
      if (credit === null) continue;
      testedWeight += def.weight;
      earned += def.weight * credit;
      scoredChecks++;
      if (status === 'failed' && def.severity === 'critical') cappedBy.push(def.id);
    }
    scoredWeightAll += testedWeight;
    applicableWeightAll += totalWeight;
    categories.push({
      category,
      label: CATEGORY_LABELS[category],
      score: testedWeight > 0 ? Math.round((100 * earned) / testedWeight) : null,
      scoredChecks,
      totalChecks,
      testedWeight,
      totalWeight,
    });
  }

  const coverage = applicableWeightAll > 0 ? scoredWeightAll / applicableWeightAll : 0;
  let weighted = 0;
  let weightSum = 0;
  for (const c of categories) {
    const w = catWeights[c.category];
    if (c.score === null || w <= 0) continue;
    weighted += w * c.score;
    weightSum += w;
  }
  const insufficientEvidence = coverage < MIN_COVERAGE || weightSum === 0;
  const uncappedOverall = insufficientEvidence ? null : Math.round(weighted / weightSum);
  const capped = uncappedOverall !== null && cappedBy.length > 0 && uncappedOverall > CRITICAL_CEILING;
  return {
    scoringVersion: SCORING_VERSION,
    overall: capped ? CRITICAL_CEILING : uncappedOverall,
    coverage: Math.round(coverage * 1000) / 1000,
    insufficientEvidence,
    cappedBy: capped ? cappedBy.sort() : [],
    uncappedOverall,
    categories,
  };
}

/** Turns failed/warning results into UI/prompt-ready findings, most severe first. */
export function buildFindings(results: readonly CheckResult[]): Finding[] {
  const findings: Finding[] = [];
  for (const r of results) {
    if (r.status !== 'failed' && r.status !== 'warning') continue;
    const def = getCheck(r.id);
    if (!def) continue;
    const f: Finding = {
      id: r.id,
      title: def.title,
      category: def.category,
      severity: r.severity,
      status: r.status,
      weight: def.weight,
      description: r.explanation,
      evidence: r.evidence,
      affected: r.affected,
      affectedCount: r.affectedCount,
      why: def.why,
      fix: def.fix,
      verify: def.verify,
      confidence: def.confidence,
    };
    if (def.limitation) f.limitation = def.limitation;
    findings.push(f);
  }
  return findings.sort(
    (a, b) => severityRank(a.severity) - severityRank(b.severity) || b.weight - a.weight || (a.status === b.status ? 0 : a.status === 'failed' ? -1 : 1) || a.id.localeCompare(b.id),
  );
}
