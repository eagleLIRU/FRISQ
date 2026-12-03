import type { ScanMode } from '../../shared/constants';
import type { CheckResult } from '../../shared/types';
import { makeDigest } from '../../worker/engine/digest';
import type { AuditContext } from '../../worker/engine/checks/helpers';
import { extractPageFacts } from '../../worker/engine/html';
import { aiBotAccess, parseRobots } from '../../worker/engine/robots';
import type { PageDigest, SiteData } from '../../worker/engine/types';
import type { SafeFetchResult } from '../../worker/security/safe-fetch';

export interface PageOpts {
  status?: number;
  headers?: Record<string, string>;
  via?: PageDigest['via'];
  depth?: number;
  contentType?: string;
  elapsedMs?: number;
  hops?: SafeFetchResult['hops'];
}

/** Builds a PageDigest from HTML exactly the way the engine does (extract facts → digest). */
export function page(url: string, html: string, o: PageOpts = {}): PageDigest {
  const status = o.status ?? 200;
  const headers = { 'content-type': 'text/html; charset=utf-8', ...(o.headers ?? {}) };
  const res: SafeFetchResult = {
    requestedUrl: url,
    finalUrl: url,
    status,
    headers,
    contentType: o.contentType ?? headers['content-type'] ?? '',
    body: html,
    bytes: html.length,
    truncated: false,
    hops: o.hops ?? [],
    elapsedMs: o.elapsedMs ?? 120,
  };
  const facts = status >= 200 && status < 300 ? extractPageFacts(html, url) : null;
  return makeDigest({ url, depth: o.depth ?? 0, via: o.via ?? 'start', res, facts });
}

export function robotsData(txt: string | null, httpStatus = 200): SiteData['robots'] {
  if (txt === null) {
    return { status: 'missing', url: 'https://example.com/robots.txt', httpStatus: 404, contentType: 'text/html', bytes: 0, parsed: null, invalidLines: 0, truncated: false, groupCount: 0, sitemaps: [], aiBots: aiBotAccess(parseRobots('')), crawlDelaySec: null };
  }
  const parsed = parseRobots(txt);
  return { status: 'found', url: 'https://example.com/robots.txt', httpStatus, contentType: 'text/plain', bytes: txt.length, parsed, invalidLines: parsed.invalidLines, truncated: parsed.truncated, groupCount: parsed.groups.length, sitemaps: parsed.sitemaps, aiBots: aiBotAccess(parsed), crawlDelaySec: null };
}

export function site(over: Partial<SiteData> = {}): SiteData {
  return {
    robots: robotsData('User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml'),
    sitemap: { status: 'found', url: 'https://example.com/sitemap.xml', discoveredVia: 'robots', httpStatus: 200, kind: 'urlset', urlCount: 12, sample: [], offsite: 0, invalidLastmod: 0, invalidLocs: 0, lastmodCount: 12, childFetched: null, children: 0 },
    llms: { status: 'not_tested', url: null, httpStatus: null, bytes: 0 },
    httpRedirect: { tested: true, status: 301, finalUrl: 'https://example.com/' },
    soft404: { tested: true, probeUrl: 'https://example.com/webdoc-probe-1', status: 404, hops: 0, finalUrl: 'https://example.com/webdoc-probe-1' },
    sitemapProbes: [],
    canonicalProbes: [],
    ...over,
  };
}

export function ctx(mode: ScanMode, pages: PageDigest[], s: SiteData = site(), extra: Partial<AuditContext> = {}): AuditContext {
  return { mode, scanId: 'test', startUrl: pages[0]?.url ?? 'https://example.com/', site: s, pages, linkChecks: [], ...extra };
}

export const byId = (results: CheckResult[], id: string): CheckResult => {
  const r = results.find((x) => x.id === id);
  if (!r) throw new Error(`no result for ${id}`);
  return r;
};

/** A well-built page that should pass every page-level check. */
export function goodHtml(o: { title?: string; desc?: string; canonical?: string; extraBody?: string; lang?: string } = {}): string {
  const title = o.title ?? 'Acme Widgets — Handmade widgets for every workshop';
  const desc = o.desc ?? 'Acme builds handmade widgets for professional workshops, with free delivery, lifetime support and a thirty day money back guarantee.';
  return `<!doctype html><html lang="${o.lang ?? 'en'}"><head><meta charset="utf-8"><title>${title}</title>
<meta name="description" content="${desc}"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="canonical" href="${o.canonical ?? 'https://example.com/'}">
<meta property="og:title" content="Acme"><meta property="og:description" content="Widgets"><meta property="og:image" content="https://example.com/og.png"><meta property="og:url" content="https://example.com/">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Acme","url":"https://example.com/","logo":"https://example.com/l.png","sameAs":["https://twitter.com/acme"],"telephone":"+1 555 0100"},{"@type":"WebSite","name":"Acme","url":"https://example.com/"}]}</script>
</head><body><a href="#main">Skip to content</a><header><nav><a href="/about">About us</a> <a href="/products">Products</a> <a href="/contact">Contact</a></nav></header>
<main id="main"><h1>Acme Widgets</h1><h2>Why choose Acme</h2><p>${'Acme has built widgets for workshops all over the world for many years. '.repeat(8)}</p><h2>Our range</h2><ul><li>Small</li><li>Large</li></ul><h3>Custom orders</h3><p>Call <a href="tel:+15550100">+1 555 0100</a> to discuss.</p><img src="/w.png" alt="A widget">${o.extraBody ?? ''}</main><footer>© Acme</footer></body></html>`;
}

export const GOOD_HEADERS = {
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'content-security-policy': "default-src 'self'",
  server: 'cloudflare',
};
