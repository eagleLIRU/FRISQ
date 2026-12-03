import { describe, expect, it } from 'vitest';
import { checksForMode, getCheck, CHECKS } from '../../shared/checks';
import { SCORING_VERSION } from '../../shared/constants';
import { buildFindings, countStatuses, creditFor, effectiveSeverity, scoreResults, CRITICAL_CEILING } from '../../shared/scoring';
import type { CheckResult, CheckStatus } from '../../shared/types';

function result(id: string, status: CheckStatus, extra: Partial<CheckResult> = {}): CheckResult {
  const def = getCheck(id)!;
  const failing = status === 'failed' || status === 'warning';
  return {
    id,
    status,
    credit: creditFor(status),
    severity: failing ? effectiveSeverity(def.severity, status as 'failed' | 'warning') : 'info',
    explanation: `${id} ${status}`,
    evidence: [],
    affected: [],
    affectedCount: 0,
    examined: 1,
    ...extra,
  };
}

const allWith = (mode: 'quick' | 'deep' | 'ai', status: CheckStatus): CheckResult[] => checksForMode(mode).map((c) => result(c.id, status));

describe('registry integrity', () => {
  it('has unique ids and complete explanatory text', () => {
    const ids = new Set(CHECKS.map((c) => c.id));
    expect(ids.size).toBe(CHECKS.length);
    for (const c of CHECKS) {
      expect(c.title.length, c.id).toBeGreaterThan(5);
      expect(c.why.length, c.id).toBeGreaterThan(20);
      expect(c.fix.length, c.id).toBeGreaterThan(20);
      expect(c.verify.length, c.id).toBeGreaterThan(5);
      expect(c.weight, c.id).toBeGreaterThanOrEqual(0);
    }
  });
  it('gives each mode its own check set (quick ⊂ deep-or-ai families)', () => {
    expect(checksForMode('quick').length).toBeGreaterThanOrEqual(15);
    expect(checksForMode('deep').length).toBeGreaterThan(checksForMode('quick').length);
    expect(checksForMode('ai').some((c) => c.category === 'ai_readiness')).toBe(true);
    expect(checksForMode('quick').some((c) => c.category === 'ai_readiness')).toBe(false);
    expect(checksForMode('deep').some((c) => c.category === 'ai_readiness')).toBe(false);
  });
  it('makes the optional llms.txt check nearly weightless', () => {
    expect(getCheck('ai.llms-txt')!.weight).toBeLessThanOrEqual(1);
  });
});

describe('creditFor / effectiveSeverity', () => {
  it('maps statuses to credit', () => {
    expect(creditFor('passed')).toBe(1);
    expect(creditFor('warning')).toBe(0.5);
    expect(creditFor('failed')).toBe(0);
    expect(creditFor('not_tested')).toBeNull();
    expect(creditFor('not_applicable')).toBeNull();
  });
  it('downgrades warnings one level, never below low, and leaves info alone', () => {
    expect(effectiveSeverity('critical', 'failed')).toBe('critical');
    expect(effectiveSeverity('critical', 'warning')).toBe('high');
    expect(effectiveSeverity('high', 'warning')).toBe('medium');
    expect(effectiveSeverity('medium', 'warning')).toBe('low');
    expect(effectiveSeverity('low', 'warning')).toBe('low');
    expect(effectiveSeverity('info', 'warning')).toBe('info');
  });
});

describe('scoreResults', () => {
  it('scores 100 when every check passes, in every mode', () => {
    for (const mode of ['quick', 'deep', 'ai'] as const) {
      const s = scoreResults(mode, allWith(mode, 'passed'));
      expect(s.overall, mode).toBe(100);
      expect(s.coverage).toBe(1);
      expect(s.insufficientEvidence).toBe(false);
      expect(s.cappedBy).toEqual([]);
      expect(s.scoringVersion).toBe(SCORING_VERSION);
    }
  });

  it('does not penalise checks that could not be tested', () => {
    const base = allWith('deep', 'passed');
    // make 25% of the checks untested – score of what remains is still 100
    const mixed = base.map((r, i) => (i % 4 === 0 ? result(r.id, 'not_tested', { reason: 'x' }) : r));
    const s = scoreResults('deep', mixed);
    expect(s.overall).toBe(100);
    expect(s.coverage).toBeLessThan(1);
    expect(s.coverage).toBeGreaterThan(0.5);
  });

  it('never counts not_tested as passed: coverage reflects it, and low coverage withholds the overall score', () => {
    const base = allWith('quick', 'not_tested');
    const s = scoreResults('quick', base);
    expect(s.overall).toBeNull();
    expect(s.insufficientEvidence).toBe(true);
    expect(s.coverage).toBe(0);
    const almost = allWith('quick', 'passed').map((r) => result(r.id, 'not_tested'));
    almost[0] = result(almost[0]!.id, 'passed');
    expect(scoreResults('quick', almost).overall).toBeNull();
  });

  it('excludes not_applicable checks from both numerator and denominator', () => {
    const rs = allWith('deep', 'passed').map((r) => (r.id === 'a11y.form-labels' ? result(r.id, 'not_applicable', { reason: 'no forms' }) : r));
    const s = scoreResults('deep', rs);
    expect(s.overall).toBe(100);
    expect(s.coverage).toBe(1);
  });

  it('gives a warning half credit and a failure zero, weighted by check weight', () => {
    const rs = allWith('quick', 'passed').map((r) => {
      if (r.id === 'idx.title') return result(r.id, 'failed'); // weight 8 of indexability
      if (r.id === 'idx.description') return result(r.id, 'warning'); // weight 6 → half
      return r;
    });
    const s = scoreResults('quick', rs);
    const idx = s.categories.find((c) => c.category === 'indexability')!;
    const w = (id: string) => getCheck(id)!.weight;
    const total = w('idx.noindex') + w('idx.title') + w('idx.description') + w('idx.canonical');
    const earned = w('idx.noindex') + 0 + 0.5 * w('idx.description') + w('idx.canonical');
    expect(idx.score).toBe(Math.round((100 * earned) / total));
    expect(idx.scoredChecks).toBe(4);
  });

  it('ignores informational (weight 0) checks entirely', () => {
    const a = scoreResults('deep', allWith('deep', 'passed'));
    const b = scoreResults('deep', allWith('deep', 'passed').map((r) => (r.id === 'tech.technologies' ? result(r.id, 'failed') : r)));
    expect(b.overall).toBe(a.overall);
  });

  it('applies the critical-failure ceiling and discloses it', () => {
    const rs = allWith('quick', 'passed').map((r) => (r.id === 'idx.noindex' ? result(r.id, 'failed') : r));
    const s = scoreResults('quick', rs);
    expect(s.uncappedOverall).toBeGreaterThan(CRITICAL_CEILING);
    expect(s.overall).toBe(CRITICAL_CEILING);
    expect(s.cappedBy).toEqual(['idx.noindex']);
  });

  it('does not cap on a critical-severity check that merely warns', () => {
    const rs = allWith('quick', 'passed').map((r) => (r.id === 'idx.noindex' ? result(r.id, 'warning') : r));
    expect(scoreResults('quick', rs).cappedBy).toEqual([]);
  });

  it('is deterministic and independent of result order', () => {
    const rs = allWith('deep', 'passed').map((r, i) => (i % 5 === 0 ? result(r.id, 'warning') : i % 7 === 0 ? result(r.id, 'failed') : r));
    const a = scoreResults('deep', rs);
    const b = scoreResults('deep', [...rs].reverse());
    expect(b).toEqual(a);
    expect(scoreResults('deep', rs)).toEqual(a);
  });

  it('treats missing results as not tested', () => {
    const rs = allWith('quick', 'passed').slice(0, 3);
    const s = scoreResults('quick', rs);
    expect(s.coverage).toBeLessThan(0.5);
    expect(s.overall).toBeNull();
  });

  it('AI mode weights AI-readiness most heavily', () => {
    const rs = allWith('ai', 'passed').map((r) => (getCheck(r.id)!.category === 'ai_readiness' ? result(r.id, 'failed') : r));
    const s = scoreResults('ai', rs);
    const rs2 = allWith('ai', 'passed').map((r) => (getCheck(r.id)!.category === 'technical' ? result(r.id, 'failed') : r));
    expect(s.overall!).toBeLessThan(scoreResults('ai', rs2).overall!);
  });
});

describe('countStatuses / buildFindings', () => {
  it('counts every status', () => {
    const rs = [result('idx.title', 'passed'), result('idx.canonical', 'failed'), result('idx.description', 'warning'), result('crawl.sitemap', 'not_tested'), result('content.h1', 'not_applicable')];
    expect(countStatuses(rs)).toEqual({ passed: 1, failed: 1, warning: 1, notTested: 1, notApplicable: 1 });
  });
  it('builds findings only from failed/warning results, most severe first, with definition text', () => {
    const rs = [
      result('content.heading-hierarchy', 'warning', { evidence: ['h2 → h4'], affected: ['https://e.com/'], affectedCount: 1 }),
      result('idx.noindex', 'failed', { evidence: ['noindex on /'] }),
      result('idx.title', 'passed'),
      result('crawl.sitemap', 'not_tested'),
      result('idx.description', 'failed'),
    ];
    const f = buildFindings(rs);
    expect(f.map((x) => x.id)).toEqual(['idx.noindex', 'idx.description', 'content.heading-hierarchy']);
    expect(f[0]).toMatchObject({ severity: 'critical', status: 'failed', title: getCheck('idx.noindex')!.title });
    expect(f[0]!.fix).toBe(getCheck('idx.noindex')!.fix);
    expect(f[2]!.affected).toEqual(['https://e.com/']);
  });
  it('includes informational results with severity info (e.g. optional llms.txt warning) after real issues', () => {
    const rs = [result('ai.llms-txt', 'warning'), result('idx.description', 'failed')];
    const f = buildFindings(rs);
    expect(f.map((x) => x.id)).toEqual(['idx.description', 'ai.llms-txt']);
    expect(f[1]!.severity).toBe('info');
  });
});
