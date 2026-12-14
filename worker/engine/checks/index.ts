import { checksForMode } from '../../../shared/checks.js';
import { buildFindings, creditFor, effectiveSeverity } from '../../../shared/scoring.js';
import { cleanText } from '../../../shared/text.js';
import type { CheckDefinition, CheckResult, CheckStatus, Severity } from '../../../shared/types.js';
import { AI_CHECKS } from './ai-checks.js';
import { CONTENT_CHECKS } from './content-checks.js';
import { CRAWL_CHECKS } from './crawl-checks.js';
import { notTested, type AuditContext, type Outcome } from './helpers.js';

export type { AuditContext } from './helpers.js';
export { buildFindings };

const IMPLEMENTATIONS: Record<string, (ctx: AuditContext) => Outcome> = { ...CRAWL_CHECKS, ...CONTENT_CHECKS, ...AI_CHECKS };

export function hasImplementation(id: string): boolean {
  return id in IMPLEMENTATIONS;
}

const MAX_EVIDENCE_LINES = 8;
const MAX_AFFECTED = 10;

function toResult(def: CheckDefinition, out: Outcome): CheckResult {
  const status: CheckStatus = out.status;
  const failing = status === 'failed' || status === 'warning';
  let credit = creditFor(status);
  if (credit !== null && out.credit !== undefined) {
    credit = status === 'passed' ? 1 : Math.min(1, Math.max(0, out.credit));
  }
  let severity: Severity = 'info';
  if (failing) severity = out.severity ?? (out.downgrade ? effectiveSeverity(def.severity, 'warning') : effectiveSeverity(def.severity, status as 'failed' | 'warning'));
  const result: CheckResult = {
    id: def.id,
    status,
    credit,
    severity,
    explanation: cleanText(out.explanation, 500),
    evidence: (out.evidence ?? []).slice(0, MAX_EVIDENCE_LINES).map((e) => cleanText(e, 400)),
    affected: (out.affected ?? []).filter(Boolean).slice(0, MAX_AFFECTED).map((u) => cleanText(u, 300)),
    affectedCount: out.affectedCount ?? out.affected?.length ?? 0,
    examined: out.examined ?? (status === 'not_tested' || status === 'not_applicable' ? 0 : 1),
  };
  if (out.reason) result.reason = cleanText(out.reason, 300);
  return result;
}

export interface EvaluatedChecks {
  results: CheckResult[];
  /** Number of failed/warning page-level checks affecting each page URL. */
  pageIssues: Record<string, number>;
}

export const countChecks = (mode: AuditContext['mode']): number => checksForMode(mode).length;

/**
 * Runs the checks defined for the scan mode against the collected evidence (all of them, or a slice so the work can be
 * spread over several bounded steps). A throwing check degrades to not_tested instead of failing the scan.
 */
export function evaluateChecks(ctx: AuditContext, slice?: { from: number; count: number }): EvaluatedChecks {
  const results: CheckResult[] = [];
  const pageIssues: Record<string, number> = {};
  const defs = checksForMode(ctx.mode);
  for (const def of slice ? defs.slice(slice.from, slice.from + slice.count) : defs) {
    const impl = IMPLEMENTATIONS[def.id];
    let out: Outcome;
    if (!impl) out = notTested('This check is not implemented in this build.');
    else {
      try {
        out = impl(ctx);
      } catch (e) {
        out = notTested(`The check could not be evaluated (${e instanceof Error ? cleanText(e.message, 120) : 'internal error'}).`);
      }
    }
    const result = toResult(def, out);
    results.push(result);
    if (def.scope === 'page' && (result.status === 'failed' || result.status === 'warning')) {
      for (const u of out.affected ?? []) pageIssues[u] = (pageIssues[u] ?? 0) + 1;
    }
  }
  return { results, pageIssues };
}
