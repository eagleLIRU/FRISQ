import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MODE_LIMITS } from '../../shared/constants';
import { createCheckpoint, requestStop, runStep } from '../../worker/engine/engine';
import { startAllFixtures, type Fixture, type FixtureKind } from '../fixtures/site-server';
import { finishRun, realDeps, result, runScan } from '../helpers/run-engine';

let fx: Record<FixtureKind, Fixture>;
let allow: string[];

beforeAll(async () => {
  fx = await startAllFixtures();
  allow = Object.values(fx).map((f) => f.origin);
});
afterAll(async () => {
  await Promise.all(Object.values(fx).map((f) => f.close()));
});

const hitPaths = (f: Fixture): string[] => f.hits.map((h) => h.path);

describe('Quick Scan against a real HTTP site', () => {
  it('fetches the start page, robots.txt and sitemap, and reports real findings', async () => {
    fx.main.hits.length = 0;
    const r = await runScan('quick', `${fx.main.origin}/`, realDeps(allow));
    expect(r.status).toBe('completed');
    const rep = r.report!;
    expect(rep.mode).toBe('quick');
    expect(rep.pages).toHaveLength(1);
    expect(rep.scope.pagesExamined).toBe(1);
    expect(result(rep, 'crawl.reachable').status).toBe('passed');
    expect(result(rep, 'crawl.robots-txt').status).toBe('passed');
    expect(result(rep, 'crawl.sitemap')).toMatchObject({ status: 'passed' });
    expect(result(rep, 'idx.title').status).toBe('passed');
    expect(result(rep, 'idx.description').status).toBe('passed');
    expect(result(rep, 'sd.present').status).toBe('passed');
    expect(result(rep, 'content.h1').status).toBe('passed');
    expect(result(rep, 'tech.https').status).toBe('failed'); // fixture is plain http — a genuine finding
    expect(result(rep, 'tech.http-redirect').status).toBe('failed');
    expect(rep.site.robots.status).toBe('found');
    expect(rep.site.sitemap).toMatchObject({ status: 'found', urlCount: 5 });
    expect(rep.scores.overall).not.toBeNull();
    // The traffic is real and polite.
    expect(hitPaths(fx.main)).toEqual(expect.arrayContaining(['/', '/robots.txt', '/sitemap.xml']));
    expect(fx.main.hits.every((h) => /WebDocBot/.test(h.userAgent))).toBe(true);
    expect(hitPaths(fx.main)).not.toContain('/about');
  });

  it('emits ordered, structured events from real execution and a final "done" event', async () => {
    const r = await runScan('quick', `${fx.main.origin}/`, realDeps(allow));
    const stages = r.events.map((e) => e.stage);
    expect(stages[0]).toBe('init');
    expect(stages.at(-1)).toBe('done');
    for (const s of ['validate', 'connect', 'robots', 'sitemap', 'analyse', 'score', 'report']) expect(stages).toContain(s);
    expect(stages.indexOf('robots')).toBeLessThan(stages.indexOf('sitemap'));
    expect(stages.indexOf('sitemap')).toBeLessThan(stages.indexOf('analyse'));
    const ts = r.events.map((e) => e.ts);
    expect([...ts].sort((a, b) => a - b)).toEqual(ts);
    for (const e of r.events) {
      expect(['info', 'running', 'ok', 'warn', 'error']).toContain(e.status);
      expect(e.message.length).toBeGreaterThan(3);
    }
    expect(r.events.find((e) => e.stage === 'connect' && e.status === 'ok')?.evidence).toMatchObject({ status: 200 });
    expect(r.progress.at(-1)).toBe(1);
    for (let i = 1; i < r.progress.length; i++) expect(r.progress[i]!).toBeGreaterThanOrEqual(r.progress[i - 1]!);
    expect(r.steps).toBeLessThanOrEqual(8);
  });

  it('reports sites without robots.txt, sitemap or metadata honestly', async () => {
    const r = await runScan('quick', `${fx.bare.origin}/`, realDeps(allow));
    const rep = r.report!;
    expect(result(rep, 'crawl.robots-txt').status).toBe('warning');
    expect(result(rep, 'crawl.sitemap').status).toBe('warning');
    expect(result(rep, 'idx.description').status).toBe('failed');
    expect(result(rep, 'sd.present').status).toBe('failed');
    expect(rep.site.robots.status).toBe('missing');
  });

  it('reports a robots.txt that blocks all crawlers as a critical failure, but still analyses the page the user asked for', async () => {
    const r = await runScan('quick', `${fx.blocked.origin}/`, realDeps(allow));
    const rep = r.report!;
    expect(result(rep, 'crawl.robots-allows')).toMatchObject({ status: 'failed', severity: 'critical' });
    expect(result(rep, 'idx.title').status).toBe('passed');
    expect(rep.scores.overall!).toBeLessThanOrEqual(69);
  });
});

describe('Deep Scan against a real HTTP site', () => {
  it('crawls internal links, respects robots.txt, verifies links and finds the planted defects', async () => {
    fx.main.hits.length = 0;
    const r = await runScan('deep', `${fx.main.origin}/`, realDeps(allow));
    const rep = r.report!;
    expect(['completed', 'partial']).toContain(r.status);
    expect(r.status).toBe('completed');
    const fetched = rep.pages.map((p) => new URL(p.url).pathname);
    for (const p of ['/', '/about', '/products', '/contact', '/no-meta', '/dup-a', '/dup-b', '/spa']) expect(fetched).toContain(p);
    // robots.txt is respected: the disallowed area is never requested.
    expect(hitPaths(fx.main).some((p) => p.startsWith('/secret'))).toBe(false);
    expect(rep.scope.notes.join(' ')).toMatch(/robots\.txt disallows/);
    // Not claiming to have inspected more than it did.
    expect(rep.scope.pagesExamined).toBeLessThanOrEqual(rep.scope.pagesDiscovered);
    expect(rep.limitations.join(' ')).toMatch(/does not execute JavaScript/);

    expect(result(rep, 'idx.duplicate-titles')).toMatchObject({ status: 'warning', affectedCount: 2 });
    expect(result(rep, 'idx.title').status).toBe('failed');
    expect(result(rep, 'idx.title').affected.some((u) => u.endsWith('/no-meta'))).toBe(true);
    expect(result(rep, 'a11y.img-alt').status).toBe('failed');
    expect(result(rep, 'a11y.img-alt').affected.some((u) => u.endsWith('/products'))).toBe(true);
    expect(result(rep, 'a11y.form-labels').status).toBe('failed');
    expect(result(rep, 'a11y.lang').status).toBe('failed');
    expect(result(rep, 'content.thin-content').affected.some((u) => u.endsWith('/spa'))).toBe(true);
    const broken = result(rep, 'crawl.broken-links');
    expect(broken.status).toBe('failed');
    expect(broken.affected.some((u) => u.endsWith('/broken'))).toBe(true);
    expect(result(rep, 'crawl.redirected-links').affected.some((u) => u.endsWith('/old-link'))).toBe(true);
    expect(result(rep, 'crawl.soft-404').status).toBe('passed');
    expect(result(rep, 'crawl.sitemap-health')).toMatchObject({ status: 'failed' }); // sitemap lists /gone (404) and an invalid lastmod
    expect(result(rep, 'tech.info-disclosure').status).toBe('warning'); // Server: nginx/1.25.3
    expect(result(rep, 'tech.technologies').evidence.join(' ')).toMatch(/nginx/);
    // The redirecting link does not create a false "duplicate title" with its destination.
    expect(result(rep, 'idx.duplicate-titles').affected.every((u) => /dup-[ab]$/.test(u))).toBe(true);

    expect(rep.scores.overall).not.toBeNull();
    expect(rep.scores.overall!).toBeLessThan(100);
    expect(rep.counts.failed).toBeGreaterThan(3);
    expect(rep.findings[0]!.severity).toMatch(/critical|high/);
  });

  it('keeps checkpoints small and serialisable (Workers Free CPU budget)', async () => {
    const r = await runScan('deep', `${fx.main.origin}/`, realDeps(allow));
    expect(Math.max(...r.checkpointBytes)).toBeLessThan(300_000);
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) JSON.parse(JSON.stringify(r.cp));
    expect((performance.now() - t0) / 20).toBeLessThan(10); // ms per stringify+parse round trip
  });

  it('stops at the page limit, marks the scan partial and explains why', async () => {
    fx.big.hits.length = 0;
    const r = await runScan('deep', `${fx.big.origin}/`, realDeps(allow));
    expect(r.status).toBe('partial');
    const rep = r.report!;
    expect(rep.pages.length).toBe(MODE_LIMITS.deep.maxPages);
    expect(rep.scope.limitsHit.join(' ')).toMatch(/Page limit reached/);
    expect(rep.limitations.join(' ')).toMatch(/Only \d+ of at least \d+ discovered pages/);
    expect(fx.big.hits.filter((h) => h.path.startsWith('/gen/')).length).toBeLessThan(MODE_LIMITS.deep.maxPages + MODE_LIMITS.deep.maxLinkChecks + 10);
    expect(rep.scope.requestsUsed).toBeLessThanOrEqual(MODE_LIMITS.deep.maxRequests);
  });

  it('never requests pages that robots.txt disallows for every user agent', async () => {
    fx.blocked.hits.length = 0;
    const r = await runScan('deep', `${fx.blocked.origin}/`, realDeps(allow));
    expect(r.status).toBe('completed');
    expect(hitPaths(fx.blocked)).not.toContain('/inner');
    expect(r.report!.scope.notes.join(' ')).toMatch(/\/inner/);
    expect(r.report!.pages).toHaveLength(1);
  });
});

describe('AI Visibility Scan against a real HTTP site', () => {
  it('reads AI crawler policy, llms.txt and server-rendered content indicators', async () => {
    const r = await runScan('ai', `${fx.main.origin}/`, realDeps(allow));
    const rep = r.report!;
    expect(r.status).toBe('partial'); // the page limit (8) is lower than the number of discoverable pages
    expect(rep.scope.limitsHit.join(' ')).toMatch(/Page limit/);
    expect(rep.site.llmsTxt.status).toBe('found');
    expect(result(rep, 'ai.llms-txt').status).toBe('passed');
    const gpt = rep.site.aiBots.find((b) => b.token === 'GPTBot');
    expect(gpt).toMatchObject({ access: 'blocked', source: 'explicit' });
    expect(rep.site.aiBots.find((b) => b.token === 'OAI-SearchBot')).toMatchObject({ access: 'partial' });
    expect(result(rep, 'ai.robots-search-bots').status).toBe('passed');
    expect(result(rep, 'ai.robots-training-bots').evidence.join(' ')).toMatch(/GPTBot/);
    expect(result(rep, 'ai.server-rendered').status).toBe('failed'); // /spa and /no-meta are essentially empty
    expect(result(rep, 'ai.server-rendered').affected.some((u) => u.endsWith('/spa'))).toBe(true);
    expect(rep.scores.categories.find((c) => c.category === 'ai_readiness')?.score).not.toBeNull();
    expect(rep.limitations.join(' ')).toMatch(/does not measure or predict/);
  });

  it('flags a JavaScript-only site as having no server-delivered content', async () => {
    const r = await runScan('ai', `${fx.spa.origin}/`, realDeps(allow));
    const rep = r.report!;
    expect(result(rep, 'ai.server-rendered').status).toBe('failed');
    expect(result(rep, 'ai.js-dependence').status).not.toBe('passed');
  });
});

describe('failure handling', () => {
  it('reports an unreachable website as a failed scan with a clear finding, not a score', async () => {
    const r = await runScan('quick', 'http://127.0.0.1:1/', realDeps([...allow, 'http://127.0.0.1:1']));
    expect(r.status).toBe('failed');
    const rep = r.report!;
    expect(result(rep, 'crawl.reachable')).toMatchObject({ status: 'failed' });
    expect(rep.scores.overall).toBeNull();
    expect(rep.scores.insufficientEvidence).toBe(true);
    expect(r.events.some((e) => e.status === 'error' && e.stage === 'connect')).toBe(true);
    expect(r.events.at(-1)).toMatchObject({ stage: 'done', status: 'error' });
  });

  it('refuses private targets without making any network request', async () => {
    const fetchSpy = vi.fn();
    const r = await runScan('quick', 'http://127.0.0.1:9999/', realDeps([], { fetch: fetchSpy as unknown as typeof fetch }));
    expect(r.status).toBe('failed');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(r.events.find((e) => e.stage === 'validate' && e.status === 'error')).toBeTruthy();
    expect(result(r.report!, 'crawl.reachable').status).toBe('failed');
  });

  it('stops when the active-time limit is reached and labels the report partial', async () => {
    let clock = 1_000_000;
    const r = await runScan('deep', `${fx.big.origin}/`, realDeps(allow, { now: () => (clock += 20_000) }));
    expect(r.status).toBe('partial');
    expect(r.report!.scope.limitsHit.join(' ')).toMatch(/Time limit/);
  });

  it('stops when the request budget is exhausted', async () => {
    let cp = createCheckpoint('abc', 'deep', `${fx.main.origin}/`, '127.0.0.1');
    let r = await runStep(cp, realDeps(allow));
    cp = JSON.parse(JSON.stringify(r.cp));
    cp.counters.requests = MODE_LIMITS.deep.maxRequests - 2;
    while (!r.done) {
      r = await runStep(cp, realDeps(allow));
      cp = JSON.parse(JSON.stringify(r.cp));
    }
    expect(r.status).toBe('partial');
    expect(r.report!.scope.limitsHit.join(' ')).toMatch(/Request budget/);
  });
});

describe('same-site sitemaps and robots reporting', () => {
  it('never fetches a sitemap that robots.txt declares on another host', async () => {
    const requested: string[] = [];
    const deps = realDeps(allow, {
      fetch: async (input, init) => {
        requested.push(input);
        if (new URL(input).pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /\nSitemap: https://elsewhere.invalid/sitemap.xml\n', { headers: { 'content-type': 'text/plain' } });
        return fetch(input, init);
      },
    });
    const r = await runScan('quick', `${fx.main.origin}/`, deps);
    expect(requested.some((u) => u.includes('elsewhere.invalid'))).toBe(false);
    expect(r.report!.site.sitemap).toMatchObject({ status: 'found' });
    expect(r.events.map((e) => e.message).join('\n')).toMatch(/another host/);
  });

  it('reports the real number of robots.txt groups, not only the ones FRISQ evaluates', async () => {
    const r = await runScan('quick', `${fx.main.origin}/`, realDeps(allow));
    expect(r.report!.site.robots.groups).toBe(3);
  });
});

describe('recovery when a step keeps dying on the hosting platform', () => {
  it('skips a page whose analysis never finishes and still produces an honest partial report', async () => {
    let skippedAt = -1;
    const r = await runScan('deep', `${fx.main.origin}/`, realDeps(allow), {
      attempts: (cp) => {
        if (cp.plan[0] === 'pages' && cp.counters.pagesFetched === 1 && skippedAt < 0) {
          skippedAt = cp.counters.pagesFetched;
          return 2;
        }
        return 0;
      },
    });
    expect(skippedAt).toBe(1);
    expect(r.status).toBe('partial');
    const rep = r.report!;
    expect(rep.pages.some((p) => p.note?.includes('step_incomplete'))).toBe(true);
    expect(rep.scope.limitsHit.join(' ')).toMatch(/skipped/);
    expect(rep.scores.overall === null || typeof rep.scores.overall === 'number').toBe(true);
  });

  it('skips optional site-level tasks at level 2 and marks their checks untested instead of passed', async () => {
    const r = await runScan('quick', `${fx.main.origin}/`, realDeps(allow), { attempts: (cp) => (cp.plan[0] === 'sitemap' ? 2 : 0) });
    expect(r.status).toBe('partial');
    expect(result(r.report!, 'crawl.sitemap').status).toBe('not_tested');
  });

  it('gives up without inventing a report when scoring itself cannot complete', async () => {
    const r = await runScan('quick', `${fx.main.origin}/`, realDeps(allow), { attempts: (cp) => (cp.plan[0] === 'analyse' ? 3 : 0) });
    expect(r.status).toBe('failed');
    expect(r.report).toBeNull();
    expect(r.events.at(-1)).toMatchObject({ stage: 'done', status: 'error' });
  });

  it('winds a repeatedly failing crawl down into analysis after the third consecutive failure', async () => {
    const r = await runScan('deep', `${fx.main.origin}/`, realDeps(allow), { attempts: (cp) => (cp.plan[0] === 'pages' && cp.counters.pagesFetched === 1 ? 3 : 0) });
    expect(r.status).toBe('partial');
    expect(r.report!.scope.limitsHit.join(' ')).toMatch(/Repeated hosting-platform limit failures/);
  });
});

describe('early termination', () => {
  it('keeps the evidence gathered so far when a scan is cancelled', async () => {
    const run = await runScan('deep', `${fx.main.origin}/`, realDeps(allow), { stopAfter: 4 });
    expect(run.status).toBeNull();
    requestStop(run.cp, 'cancelled');
    // Nothing is cancelled yet: the backend still has to wind down through its normal bounded steps.
    expect(run.cp.plan).toEqual(['analyse', 'finalize']);
    const out = await finishRun(run.cp, realDeps(allow));
    expect(out.status).toBe('cancelled');
    expect(out.report).not.toBeNull();
    expect(out.report!.status).toBe('cancelled');
    expect(out.report!.pages.length).toBeGreaterThan(0);
    // Checks that never ran are untested, never passed.
    expect(result(out.report!, 'crawl.broken-links').status).not.toBe('passed');
    expect(out.events.at(-1)!.message).toMatch(/cancelled/i);
    expect(out.steps).toBeLessThanOrEqual(6);
  });

  it('produces no report when cancelled before anything was fetched', async () => {
    const cp = createCheckpoint('abc', 'quick', `${fx.main.origin}/`, '127.0.0.1');
    requestStop(cp, 'cancelled');
    const out = await finishRun(cp, realDeps(allow));
    expect(out.report).toBeNull();
    expect(out.status).toBe('cancelled');
    expect(out.cp.pages).toHaveLength(0);
  });

  it('marks abandoned scans as interrupted', async () => {
    const run = await runScan('deep', `${fx.main.origin}/`, realDeps(allow), { stopAfter: 3 });
    requestStop(run.cp, 'interrupted');
    const out = await finishRun(run.cp, realDeps(allow));
    expect(out.status).toBe('interrupted');
    expect(out.report!.status).toBe('interrupted');
  });
});
