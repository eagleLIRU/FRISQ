import { describe, expect, it } from 'vitest';
import { checksForMode } from '../../shared/checks';
import { SCAN_MODES } from '../../shared/constants';
import { scoreResults } from '../../shared/scoring';
import { evaluateChecks, hasImplementation } from '../../worker/engine/checks';
import type { LinkCheck } from '../../worker/engine/types';
import { byId, ctx, goodHtml, GOOD_HEADERS, page, robotsData, site } from '../helpers/ctx';

const U = 'https://example.com/';
const goodStart = () => page(U, goodHtml(), { headers: GOOD_HEADERS });

describe('check implementations', () => {
  it('implements every registered check', () => {
    for (const mode of SCAN_MODES) for (const def of checksForMode(mode)) expect(hasImplementation(def.id), def.id).toBe(true);
  });

  it('never throws on an empty context and never reports page checks as passed without a page', () => {
    for (const mode of SCAN_MODES) {
      const { results } = evaluateChecks(ctx(mode, []));
      expect(results).toHaveLength(checksForMode(mode).length);
      for (const def of checksForMode(mode).filter((d) => d.scope === 'page')) {
        expect(byId(results, def.id).status, def.id).toBe('not_tested');
      }
    }
  });
});

describe('Quick Scan evaluation', () => {
  it('a healthy site passes everything and scores 100', () => {
    const { results } = evaluateChecks(ctx('quick', [goodStart()]));
    for (const r of results) expect(r.status, `${r.id}: ${r.explanation}`).toBe('passed');
    expect(scoreResults('quick', results).overall).toBe(100);
  });

  it('a poor site fails the right checks with evidence and scores low', () => {
    const html = '<html><head><meta name="robots" content="noindex"></head><body><p>Hi</p></body></html>';
    const start = page('http://example.com/', html);
    const s = site({
      robots: robotsData('User-agent: *\nDisallow: /'),
      sitemap: { status: 'missing', url: 'http://example.com/sitemap.xml', discoveredVia: 'default', httpStatus: 404, kind: null, urlCount: 0, sample: [], offsite: 0, invalidLastmod: 0, invalidLocs: 0, lastmodCount: 0, childFetched: null, children: 0 },
      httpRedirect: { tested: true, status: 200, finalUrl: 'http://example.com/' },
    });
    const { results } = evaluateChecks(ctx('quick', [start], s));
    expect(byId(results, 'idx.noindex')).toMatchObject({ status: 'failed', severity: 'critical' });
    expect(byId(results, 'idx.title').status).toBe('failed');
    expect(byId(results, 'idx.description').status).toBe('failed');
    expect(byId(results, 'content.h1').status).toBe('failed');
    expect(byId(results, 'sd.present').status).toBe('failed');
    expect(byId(results, 'tech.https').status).toBe('failed');
    expect(byId(results, 'tech.http-redirect').status).toBe('failed');
    expect(byId(results, 'crawl.robots-allows').status).toBe('failed');
    expect(byId(results, 'crawl.sitemap').status).toBe('warning');
    expect(byId(results, 'idx.canonical')).toMatchObject({ status: 'warning', severity: 'low' });
    expect(byId(results, 'idx.title').evidence.join(' ')).toMatch(/no <title>/);
    expect(byId(results, 'crawl.robots-allows').evidence.join(' ')).toMatch(/Disallow: \//);
    const scores = scoreResults('quick', results);
    expect(scores.overall).not.toBeNull();
    expect(scores.overall!).toBeLessThanOrEqual(69);
    expect(scores.overall!).toBeLessThan(40); // many failures, not merely the ceiling
  });

  it('flags missing, short and long titles and descriptions separately', () => {
    const cases: Array<[string, string]> = [
      ['Hi', 'warning'],
      ['T'.repeat(90), 'warning'],
      ['A perfectly sized page title here', 'passed'],
    ];
    for (const [title, expected] of cases) {
      const { results } = evaluateChecks(ctx('quick', [page(U, goodHtml({ title }), { headers: GOOD_HEADERS })]));
      expect(byId(results, 'idx.title').status, title).toBe(expected);
    }
    const { results } = evaluateChecks(ctx('quick', [page(U, goodHtml({ desc: 'Too short.' }), { headers: GOOD_HEADERS })]));
    expect(byId(results, 'idx.description').status).toBe('warning');
  });

  it('treats a non-successful start URL as a failure and leaves page checks untested (not passed)', () => {
    const start = page(U, '<html><title>Not found</title></html>', { status: 404 });
    const { results } = evaluateChecks(ctx('quick', [start]));
    const r = byId(results, 'crawl.reachable');
    expect(r.status).toBe('failed');
    expect(r.explanation).toMatch(/404/);
    expect(byId(results, 'idx.title').status).toBe('not_tested');
    expect(byId(results, 'content.h1').status).toBe('not_tested');
    const scores = scoreResults('quick', results);
    expect(scores.coverage).toBeLessThan(0.5);
    expect(scores.overall).toBeNull();
  });

  it('explains transport failures such as DNS errors', () => {
    const failedStart = { ...page(U, ''), status: 0, ok: false, isHtml: false, facts: null, error: { code: 'dns_not_found', message: 'No DNS records found for example.com.' } };
    const { results } = evaluateChecks(ctx('quick', [failedStart]));
    expect(byId(results, 'crawl.reachable').status).toBe('failed');
    expect(byId(results, 'crawl.reachable').explanation).toMatch(/does not resolve/);
    expect(byId(results, 'crawl.redirects').status).toBe('not_tested');
    expect(byId(results, 'tech.https').status).toBe('passed'); // protocol is https by URL; reachability is reported elsewhere
  });

  it('grades redirect chains', () => {
    const hop = (from: string, to: string) => ({ from, to, status: 301 });
    const one = page(U, goodHtml(), { headers: GOOD_HEADERS, hops: [hop('http://example.com/', U)] });
    const two = page(U, goodHtml(), { headers: GOOD_HEADERS, hops: [hop('http://example.com/', 'https://example.com'), hop('https://example.com', U)] });
    const three = page(U, goodHtml(), { headers: GOOD_HEADERS, hops: [hop('a', 'b'), hop('b', 'c'), hop('c', U)] });
    expect(byId(evaluateChecks(ctx('quick', [one])).results, 'crawl.redirects').status).toBe('passed');
    expect(byId(evaluateChecks(ctx('quick', [two])).results, 'crawl.redirects').status).toBe('warning');
    expect(byId(evaluateChecks(ctx('quick', [three])).results, 'crawl.redirects').status).toBe('failed');
  });

  it('grades response time and records it as heuristic evidence', () => {
    const fast = evaluateChecks(ctx('quick', [page(U, goodHtml(), { headers: GOOD_HEADERS, elapsedMs: 300 })])).results;
    const slow = evaluateChecks(ctx('quick', [page(U, goodHtml(), { headers: GOOD_HEADERS, elapsedMs: 2500 })])).results;
    expect(byId(fast, 'tech.response-time').status).toBe('passed');
    expect(byId(slow, 'tech.response-time').status).toBe('failed');
  });

  it('reports robots.txt server errors as a failure and does not guess crawler access', () => {
    const s = site({ robots: { ...robotsData(null), status: 'unreachable', httpStatus: 503, note: 'GET robots.txt → 503' } });
    const { results } = evaluateChecks(ctx('quick', [goodStart()], s));
    expect(byId(results, 'crawl.robots-txt').status).toBe('failed');
    expect(byId(results, 'crawl.robots-allows').status).toBe('not_tested');
  });

  it('sanitises evidence derived from the crawled page (control characters, length)', () => {
    const evilTitle = `\u0007\u001b[31mEVIL${'x'.repeat(2000)}`;
    const { results } = evaluateChecks(ctx('quick', [page(U, goodHtml({ title: evilTitle }), { headers: GOOD_HEADERS })]));
    const r = byId(results, 'idx.title');
    for (const line of r.evidence) {
      expect(line.length).toBeLessThanOrEqual(400);
      // eslint-disable-next-line no-control-regex
      expect(/[\u0000-\u001f\u007f]/.test(line)).toBe(false);
    }
  });
});

describe('Deep Scan evaluation', () => {
  const pageN = (n: number, html: string, extra: Parameters<typeof page>[2] = {}) =>
    page(`https://example.com/p${n}`, html, { via: 'link', depth: 1, headers: GOOD_HEADERS, ...extra });

  it('aggregates across pages, lists affected URLs and downgrades severity when only a small share fails', () => {
    const others = [1, 2, 3, 4, 5].map((n) =>
      pageN(n, n === 3 ? goodHtml({ title: `Page ${n} about widgets and tools`, desc: 'x' }).replace(/<meta name="description"[^>]*>/, '') : goodHtml({ title: `Page ${n} about widgets and tools` })),
    );
    const { results, pageIssues } = evaluateChecks(ctx('deep', [goodStart(), ...others]));
    const d = byId(results, 'idx.description');
    expect(d.status).toBe('failed');
    expect(d.affectedCount).toBe(1);
    expect(d.affected).toEqual(['https://example.com/p3']);
    expect(d.examined).toBe(6);
    expect(d.credit).toBeCloseTo(5 / 6, 5);
    expect(d.severity).toBe('low'); // medium downgraded: 1 of 6 pages, not the start page
    expect(pageIssues['https://example.com/p3']).toBeGreaterThan(0);
  });

  it('does not downgrade when the start page itself fails', () => {
    const start = page(U, goodHtml().replace(/<meta name="description"[^>]*>/, ''), { headers: GOOD_HEADERS });
    const { results } = evaluateChecks(ctx('deep', [start, ...[1, 2, 3, 4, 5].map((n) => pageN(n, goodHtml({ title: `Page ${n} about widgets and tools` })))]));
    expect(byId(results, 'idx.description').severity).toBe('medium');
  });

  it('detects duplicate titles and descriptions', () => {
    const a = pageN(1, goodHtml({ title: 'Same title for two pages' }));
    const b = pageN(2, goodHtml({ title: 'Same title for two pages' }));
    const { results } = evaluateChecks(ctx('deep', [goodStart(), a, b]));
    const r = byId(results, 'idx.duplicate-titles');
    expect(r.status).toBe('warning');
    expect(r.affectedCount).toBe(2);
    expect(r.evidence[0]).toMatch(/Same title for two pages/i);
  });

  it('reports broken internal links with their referrers and scales credit by share', () => {
    const linkChecks: LinkCheck[] = [
      { url: 'https://example.com/gone', status: 404, finalUrl: 'https://example.com/gone', hops: 0, refs: 3, from: [U] },
      { url: 'https://example.com/ok', status: 200, finalUrl: 'https://example.com/ok', hops: 0, refs: 1, from: [U] },
      { url: 'https://example.com/old', status: 200, finalUrl: 'https://example.com/new', hops: 1, refs: 1, from: [U] },
      { url: 'https://example.com/slow', status: 0, finalUrl: 'https://example.com/slow', hops: 0, refs: 1, from: [U], error: 'timeout' },
    ];
    const { results } = evaluateChecks(ctx('deep', [goodStart()], site(), { linkChecks }));
    const broken = byId(results, 'crawl.broken-links');
    expect(broken.status).toBe('failed');
    expect(broken.affected).toEqual(['https://example.com/gone']);
    expect(broken.evidence.join(' ')).toMatch(/404 https:\/\/example\.com\/gone/);
    expect(broken.evidence.join(' ')).toMatch(/could not be verified/);
    expect(byId(results, 'crawl.redirected-links').status).toBe('warning');
  });

  it('includes crawled pages that return errors among broken links', () => {
    const dead = pageN(9, '<html></html>', { status: 404 });
    const { results } = evaluateChecks(ctx('deep', [goodStart(), dead]));
    expect(byId(results, 'crawl.broken-links').affected).toEqual(['https://example.com/p9']);
  });

  it('marks broken-link checking not applicable when there are no internal links to verify', () => {
    const lonely = page(U, '<html lang="en"><head><title>A lonely page title</title></head><body><h1>Hi</h1></body></html>', { headers: GOOD_HEADERS });
    expect(byId(evaluateChecks(ctx('deep', [lonely])).results, 'crawl.broken-links').status).toBe('not_applicable');
  });

  it('flags accessibility problems', () => {
    const bad = goodHtml({ extraBody: '<img src="/a.png"><a href="/x"></a><input type="text" id="q"><button></button>' }).replace('width=device-width, initial-scale=1', 'width=device-width, user-scalable=no').replace('<html lang="en">', '<html>');
    const { results } = evaluateChecks(ctx('deep', [page(U, bad, { headers: GOOD_HEADERS })]));
    expect(byId(results, 'a11y.img-alt').status).toBe('failed');
    expect(byId(results, 'a11y.link-names').status).toBe('failed');
    expect(byId(results, 'a11y.form-labels').status).toBe('failed');
    expect(byId(results, 'a11y.button-names').status).toBe('failed');
    expect(byId(results, 'a11y.viewport').status).toBe('failed');
    expect(byId(results, 'a11y.lang').status).toBe('failed');
  });

  it('marks form-label and image checks not applicable when the page has no forms or images', () => {
    const plain = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Plain page without extras</title></head><body><main><h1>Plain</h1><p>text</p></main></body></html>';
    const { results } = evaluateChecks(ctx('deep', [page(U, plain, { headers: GOOD_HEADERS })]));
    expect(byId(results, 'a11y.form-labels').status).toBe('not_applicable');
    expect(byId(results, 'a11y.img-alt').status).toBe('not_applicable');
  });

  it('checks security headers proportionally', () => {
    const none = evaluateChecks(ctx('deep', [page(U, goodHtml(), { headers: {} })])).results;
    expect(byId(none, 'tech.security-headers')).toMatchObject({ status: 'failed', credit: 0 });
    expect(byId(none, 'tech.hsts').status).toBe('failed');
    const some = evaluateChecks(ctx('deep', [page(U, goodHtml(), { headers: { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' } })])).results;
    expect(byId(some, 'tech.security-headers')).toMatchObject({ status: 'warning', credit: 0.5 });
    const all = evaluateChecks(ctx('deep', [goodStart()])).results;
    expect(byId(all, 'tech.security-headers').status).toBe('passed');
    expect(byId(all, 'tech.hsts').status).toBe('passed');
  });

  it('detects mixed content on https pages only', () => {
    const html = goodHtml({ extraBody: '<img src="http://cdn.example.net/x.png" alt="x">' });
    expect(byId(evaluateChecks(ctx('deep', [page(U, html, { headers: GOOD_HEADERS })])).results, 'tech.mixed-content').status).toBe('failed');
    expect(byId(evaluateChecks(ctx('deep', [page('http://example.com/', html)])).results, 'tech.mixed-content').status).toBe('not_applicable');
  });

  it('soft-404 detection', () => {
    const soft = site({ soft404: { tested: true, probeUrl: 'https://example.com/webdoc-probe-1', status: 200, hops: 0, finalUrl: 'https://example.com/webdoc-probe-1' } });
    expect(byId(evaluateChecks(ctx('deep', [goodStart()], soft)).results, 'crawl.soft-404').status).toBe('failed');
    const blocked = site({ soft404: { tested: true, probeUrl: 'x', status: 403, hops: 0, finalUrl: 'x' } });
    expect(byId(evaluateChecks(ctx('deep', [goodStart()], blocked)).results, 'crawl.soft-404').status).toBe('not_tested');
  });

  it('lists detected technologies as informational and unscored', () => {
    const start = page(U, goodHtml({ extraBody: '<script src="/wp-content/themes/x/app.js"></script>' }), { headers: { ...GOOD_HEADERS, server: 'nginx/1.25.3' } });
    const { results } = evaluateChecks(ctx('deep', [start]));
    const t = byId(results, 'tech.technologies');
    expect(t.evidence.join(' ')).toMatch(/WordPress/);
    expect(t.evidence.join(' ')).toMatch(/nginx/);
    expect(byId(results, 'tech.info-disclosure').status).toBe('warning');
  });

  it('verifies canonical targets using crawled pages and probes', () => {
    const p1 = pageN(1, goodHtml({ canonical: 'https://example.com/canonical-target' }));
    const s = site({ canonicalProbes: [{ url: 'https://example.com/canonical-target', status: 404, finalUrl: 'https://example.com/canonical-target', hops: 0 }] });
    expect(byId(evaluateChecks(ctx('deep', [goodStart(), p1], s)).results, 'idx.canonical-target').status).toBe('failed');
    const okProbe = site({ canonicalProbes: [{ url: 'https://example.com/canonical-target', status: 200, finalUrl: 'https://example.com/canonical-target', hops: 0 }] });
    expect(byId(evaluateChecks(ctx('deep', [goodStart(), p1], okProbe)).results, 'idx.canonical-target').status).toBe('passed');
    expect(byId(evaluateChecks(ctx('deep', [goodStart(), p1], site())).results, 'idx.canonical-target').status).toBe('not_tested');
  });
});

describe('AI Visibility Scan evaluation', () => {
  const run = (html: string, s = site(), headers: Record<string, string> = GOOD_HEADERS) => evaluateChecks(ctx('ai', [page(U, html, { headers })], s)).results;

  it('a well-structured, crawlable site passes the AI readiness checks (llms.txt stays informational)', () => {
    const results = run(goodHtml(), site({ llms: { status: 'missing', url: 'https://example.com/llms.txt', httpStatus: 404, bytes: 0 } }));
    for (const id of ['ai.robots-search-bots', 'ai.meta-directives', 'ai.server-rendered', 'ai.semantic-structure', 'ai.structured-data', 'ai.entity-clarity', 'ai.canonical-consistency', 'ai.heading-clarity']) {
      expect(byId(results, id).status, `${id}: ${byId(results, id).explanation}`).toBe('passed');
    }
    const llms = byId(results, 'ai.llms-txt');
    expect(llms.status).toBe('warning');
    expect(llms.severity).toBe('info');
    const scores = scoreResults('ai', results);
    expect(scores.overall!).toBeGreaterThanOrEqual(95);
  });

  it('does not penalise heavily for a missing llms.txt', () => {
    const missing = scoreResults('ai', run(goodHtml(), site({ llms: { status: 'missing', url: null, httpStatus: 404, bytes: 0 } }))).overall!;
    const present = scoreResults('ai', run(goodHtml(), site({ llms: { status: 'found', url: 'https://example.com/llms.txt', httpStatus: 200, bytes: 90 } }))).overall!;
    expect(present - missing).toBeLessThanOrEqual(1);
  });

  it('reads per-bot robots policy: partial block warns, total block fails, training-only blocks are not scored', () => {
    const one = run(goodHtml(), site({ robots: robotsData('User-agent: OAI-SearchBot\nDisallow: /') }));
    expect(byId(one, 'ai.robots-search-bots').status).toBe('warning');
    expect(byId(one, 'ai.robots-search-bots').evidence[0]).toMatch(/OAI-SearchBot/);
    const all = run(goodHtml(), site({ robots: robotsData('User-agent: *\nDisallow: /') }));
    expect(byId(all, 'ai.robots-search-bots').status).toBe('failed');
    const training = run(goodHtml(), site({ robots: robotsData('User-agent: GPTBot\nDisallow: /\nUser-agent: ClaudeBot\nDisallow: /') }));
    expect(byId(training, 'ai.robots-search-bots').status).toBe('passed');
    expect(byId(training, 'ai.robots-training-bots').status).toBe('passed');
    expect(byId(training, 'ai.robots-training-bots').evidence.join(' ')).toMatch(/GPTBot/);
  });

  it('flags JavaScript-only app shells as having no server-delivered content', () => {
    const shell = '<!doctype html><html lang="en"><head><title>App</title></head><body><div id="root"></div><script src="/a.js"></script><noscript>Please enable JavaScript to run this app.</noscript></body></html>';
    const results = run(shell);
    expect(byId(results, 'ai.server-rendered').status).toBe('failed');
    expect(byId(results, 'ai.server-rendered').explanation).toMatch(/JavaScript|HTML response/i);
    expect(['warning', 'failed']).toContain(byId(results, 'ai.js-dependence').status);
  });

  it('flags restrictive page-level directives', () => {
    const noai = run(goodHtml().replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta name="robots" content="noai, nosnippet">'));
    expect(byId(noai, 'ai.meta-directives').status).toBe('warning');
    const header = run(goodHtml(), site(), { ...GOOD_HEADERS, 'x-robots-tag': 'noindex' });
    expect(byId(header, 'ai.meta-directives').status).toBe('failed');
    const bot = run(goodHtml().replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta name="gptbot" content="noindex">'));
    expect(byId(bot, 'ai.meta-directives').status).toBe('failed');
  });

  it('detects missing organisation entities and inconsistent business details', () => {
    const noEntity = run(goodHtml().replace(/<script type="application\/ld\+json">.*?<\/script>/s, ''));
    expect(byId(noEntity, 'ai.entity-clarity').status).toBe('failed');
    expect(byId(noEntity, 'ai.structured-data').status).toBe('failed');
    const p2 = page('https://example.com/contact', goodHtml().replace('+1 555 0100', '+1 555 9999'), { via: 'link', depth: 1, headers: GOOD_HEADERS });
    const results = evaluateChecks(ctx('ai', [goodStart(), p2])).results;
    expect(byId(results, 'ai.business-consistency').status).toBe('failed');
    expect(byId(results, 'sd.consistency').status).toBe('passed');
  });

  it('flags canonical / og:url disagreement', () => {
    const results = run(goodHtml().replace('og:url" content="https://example.com/"', 'og:url" content="https://example.com/other"'));
    expect(byId(results, 'ai.canonical-consistency').status).toBe('warning');
  });
});

describe('summary wording', () => {
  it('uses singular verbs when only one page was examined', () => {
    const bad = page(U, goodHtml().replace(/<img[^>]*>/, '<img src="/x.png">'), { headers: GOOD_HEADERS });
    const { results } = evaluateChecks(ctx('deep', [bad]));
    expect(byId(results, 'a11y.img-alt').explanation).toBe('The examined page has images without alt text.');
    const ok = evaluateChecks(ctx('quick', [goodStart()])).results;
    expect(byId(ok, 'idx.title').explanation).toBe('The examined page has a descriptive title.');
    expect(byId(ok, 'idx.noindex').explanation).toBe('The examined page is not blocked from indexing.');
  });
});
