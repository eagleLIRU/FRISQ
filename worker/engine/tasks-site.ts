import { HTTP_LIMITS, MODE_LIMITS } from '../../shared/constants.js';
import { cleanText, formatBytes, plural } from '../../shared/text.js';
import { isInternalUrl, validateTargetUrl } from '../security/url.js';
import { assertPublicHost, SafeFetchError } from '../security/safe-fetch.js';
import { fixedMs, parseCap, siteUrl, tryFetch, type StepCtx } from './context.js';
import { failedDigest, makeDigest } from './digest.js';
import { extractPageFacts } from './html.js';
import { aiBotAccess, crawlDelayFor, parseRobots, type ParsedRobots } from './robots.js';
import { parseSitemap } from './sitemap.js';
import { markSeen, recordLinks, STEP_INCOMPLETE, STEP_INCOMPLETE_MESSAGE } from './tasks-crawl.js';
import type { RobotsData, SitemapData, Task } from './types.js';

export const MODE_LABEL = { quick: 'Quick Scan', deep: 'Deep Scan', ai: 'AI Visibility Scan' } as const;

const CRAWL_TASKS: readonly Task[] = ['soft404', 'pages', 'links', 'extras'];
const KEEP_FOR_ROBOTS_TOKENS = new Set(['*', 'webdocbot', 'googlebot']);

function failStart(c: StepCtx, code: string, message: string, hops: Parameters<typeof failedDigest>[5] = []): void {
  c.cp.pages.push(failedDigest(c.cp.startUrl, 0, 'start', code, message, hops));
  c.cp.site.startError = { code, message: cleanText(message, 200) };
  c.cp.failure = cleanText(message, 200);
  c.cp.plan = ['finalize'];
  c.emit('connect', 'error', `Could not reach the website — ${cleanText(message, 160)}`, { code });
}

export async function taskStart(c: StepCtx): Promise<void> {
  const { cp } = c;
  const lim = MODE_LIMITS[cp.mode];
  cp.startedAt = c.deps.now();
  c.emit('init', 'info', `${MODE_LABEL[cp.mode]} started for ${cp.startUrl}`, {
    limits: { maxPages: lim.maxPages, maxDepth: lim.maxDepth, maxRequests: lim.maxRequests, maxDurationSeconds: lim.maxDurationMs / 1000, perRequestTimeoutSeconds: HTTP_LIMITS.timeoutMs / 1000 },
    scanId: cp.scanId,
  });
  if (c.level >= 2) {
    failStart(c, STEP_INCOMPLETE, `The start page could not be processed: ${STEP_INCOMPLETE_MESSAGE}.`);
    return;
  }
  c.emit('validate', 'running', 'Validating target URL…');
  const v = validateTargetUrl(cp.startUrl, { allowOrigins: c.deps.allowOrigins });
  if (v.ok === false) {
    c.emit('validate', 'error', v.message, { code: v.code });
    failStart(c, v.code, v.message);
    return;
  }
  if (!v.devAllowed) {
    let addresses: string[];
    try {
      addresses = await assertPublicHost(v.host, c.safe);
    } catch (e) {
      const err = e instanceof SafeFetchError ? e : new SafeFetchError('network_error', 'Unexpected validation error');
      c.emit('validate', 'error', err.message, { code: err.code });
      failStart(c, err.code, err.message);
      return;
    }
    c.emit('validate', 'ok', `URL verified — ${v.host} resolves to ${plural(addresses.length, 'public address', 'public addresses')}`, { host: v.host, addresses: addresses.slice(0, 6) });
  } else {
    c.emit('validate', 'warn', `URL accepted via the development allow-list (${v.origin}); DNS safety checks skipped. This never applies in production.`, { origin: v.origin });
  }

  c.emit('connect', 'running', `Connecting to ${v.normalized}…`);
  const out = await tryFetch(c, cp.startUrl, { maxBytes: HTTP_LIMITS.maxHtmlBytes });
  if (out.ok === false) {
    failStart(c, out.error.code, out.error.message, out.error.hops);
    return;
  }
  const res = out.res;
  const isHtml = /html|xhtml/i.test(res.contentType) || (res.contentType === '' && res.body.trimStart().startsWith('<'));
  const facts = isHtml && res.status >= 200 && res.status < 300 ? extractPageFacts(res.body, res.finalUrl, parseCap(c)) : null;
  const digest = makeDigest({ url: cp.startUrl, depth: 0, via: 'start', res, facts });
  cp.pages.push(digest);
  markSeen(cp, cp.startUrl);
  markSeen(cp, res.finalUrl);

  const summary = `HTTP ${res.status} · ${formatBytes(res.bytes)} · ${fixedMs(res.elapsedMs)} · ${res.contentType.split(';')[0] || 'unknown type'}`;
  const evidence = { status: res.status, finalUrl: res.finalUrl, redirects: res.hops.map((h) => `${h.status} ${h.from} → ${h.to}`), bytes: res.bytes, elapsedMs: res.elapsedMs, truncated: res.truncated, headers: digest.headers };
  if (digest.ok) c.emit('connect', 'ok', `Connection established — ${summary}`, evidence);
  else c.emit('connect', 'error', `The start URL answered with an error — ${summary}`, evidence);
  if (res.hops.length) c.emit('connect', res.hops.length > 1 ? 'warn' : 'info', `Followed ${plural(res.hops.length, 'redirect')} → ${res.finalUrl}`, { hops: res.hops });

  if (facts) {
    c.emit('crawl', 'running', 'Extracting page metadata and structure…');
    c.emit('crawl', 'ok', `Page analysed — ${facts.title ? `title "${cleanText(facts.title, 60)}"` : 'no title'} · ${plural(facts.headings.length, 'heading')} · ${plural(facts.linkTotal, 'link')} · ${plural(facts.imageTotal, 'image')} · ${plural(facts.jsonLd.length, 'JSON-LD block')} · ${facts.text.words} words`, {
      url: res.finalUrl,
      title: facts.title,
      description: facts.description,
      canonical: facts.canonical,
      h1Count: facts.h1Count,
      words: facts.text.words,
      jsonLdTypes: facts.jsonLd.flatMap((j) => j.types).slice(0, 8),
      htmlTruncated: facts.htmlTruncated || res.truncated,
    });
    if (res.truncated) cp.notes.push(`The start page HTML exceeded ${formatBytes(HTTP_LIMITS.maxHtmlBytes)} and was truncated for analysis.`);
    if (cp.mode !== 'quick') recordLinks(cp, facts, res.finalUrl, 0);
  } else if (digest.ok) {
    c.emit('crawl', 'warn', `The start URL is not an HTML page (${res.contentType || 'unknown content type'}), so page-level checks will be skipped.`);
  }
  if (digest.ok === false || !facts) cp.plan = cp.plan.filter((t) => !CRAWL_TASKS.includes(t));
}

function reduceRobots(parsed: ParsedRobots): ParsedRobots {
  const groups = parsed.groups.filter((g) => g.agents.some((a) => KEEP_FOR_ROBOTS_TOKENS.has(a)));
  return { ...parsed, groups: groups.map((g) => ({ ...g, rules: g.rules.slice(0, 300) })) };
}

const looksLikeHtml = (body: string): boolean => /^\s*(<!doctype html|<html|<head|<body)/i.test(body.slice(0, 300));

export async function taskRobots(c: StepCtx): Promise<void> {
  const { cp } = c;
  const url = siteUrl(cp, '/robots.txt');
  c.emit('robots', 'running', 'Reading robots.txt…');
  const base: RobotsData = { status: 'not_tested', url, httpStatus: null, contentType: '', bytes: 0, parsed: null, invalidLines: 0, truncated: false, groupCount: 0, sitemaps: [], aiBots: [], crawlDelaySec: null };
  const out = await tryFetch(c, url, { maxBytes: HTTP_LIMITS.maxRobotsBytes, accept: 'text/plain,*/*;q=0.5' });
  if (out.ok === false) {
    cp.site.robots = { ...base, status: 'unreachable', note: `${out.error.code}: ${out.error.message}` };
    c.emit('robots', 'error', `robots.txt could not be retrieved — ${out.error.code}`, { url, code: out.error.code });
    return;
  }
  const res = out.res;
  base.httpStatus = res.status;
  base.contentType = cleanText(res.contentType, 80);
  base.bytes = res.bytes;
  if (res.status >= 500 || res.status === 429) {
    cp.site.robots = { ...base, status: 'unreachable', note: `GET ${url} → ${res.status}` };
    c.emit('robots', 'error', `robots.txt is unavailable (HTTP ${res.status}); crawlers may pause crawling`, { url, status: res.status });
    return;
  }
  if (res.status >= 400) {
    cp.site.robots = { ...base, status: 'missing', aiBots: aiBotAccess(parseRobots('')) };
    c.emit('robots', 'warn', `No robots.txt (HTTP ${res.status}) — all crawling is allowed by default`, { url, status: res.status });
    return;
  }
  if (res.status !== 200 || looksLikeHtml(res.body) || res.bodySkipped === 'not_text') {
    cp.site.robots = { ...base, status: 'invalid', aiBots: aiBotAccess(parseRobots('')) };
    c.emit('robots', 'warn', 'The robots.txt URL answered, but the content is not a robots file', { url, status: res.status, contentType: res.contentType });
    return;
  }
  const parsed = parseRobots(res.body);
  const delay = crawlDelayFor(parsed, 'webdocbot') ?? crawlDelayFor(parsed, '*');
  cp.site.robots = {
    ...base,
    status: 'found',
    parsed: reduceRobots(parsed),
    invalidLines: parsed.invalidLines,
    truncated: parsed.truncated,
    groupCount: parsed.groups.length,
    sitemaps: parsed.sitemaps,
    aiBots: aiBotAccess(parsed),
    crawlDelaySec: delay,
  };
  const status = parsed.invalidLines > 0 ? 'warn' : 'ok';
  c.emit('robots', status, `robots.txt analysed — ${plural(parsed.groups.length, 'group')}, ${plural(parsed.sitemaps.length, 'sitemap declaration')}${parsed.invalidLines ? `, ${plural(parsed.invalidLines, 'malformed line')}` : ''}${delay ? `, crawl-delay ${delay}s` : ''}`, {
    url, bytes: res.bytes, groups: parsed.groups.length, sitemaps: parsed.sitemaps, invalidLines: parsed.invalidLines,
  });
}

export async function taskSitemap(c: StepCtx): Promise<void> {
  const { cp } = c;
  // Only same-site sitemaps are fetched: a robots.txt must not be able to steer FRISQ towards arbitrary third-party URLs.
  const declaredAll = cp.site.robots.sitemaps;
  const declared = declaredAll.find((u) => isInternalUrl(cp.startUrl, u));
  const ignoredOffSite = declaredAll.length - declaredAll.filter((u) => isInternalUrl(cp.startUrl, u)).length;
  const candidates = declared ? [declared] : [siteUrl(cp, '/sitemap.xml'), siteUrl(cp, '/sitemap_index.xml')];
  const via: SitemapData['discoveredVia'] = declared ? 'robots' : 'default';
  c.emit('sitemap', 'running', declared ? `Reading sitemap declared in robots.txt…` : 'Looking for a sitemap at /sitemap.xml…');
  if (ignoredOffSite > 0) c.emit('sitemap', 'info', `${plural(ignoredOffSite, 'sitemap declaration')} in robots.txt point to another host and ${ignoredOffSite === 1 ? 'was' : 'were'} not fetched (FRISQ only reads same-site sitemaps)`);
  const empty: SitemapData = { status: 'missing', url: candidates[0] ?? null, discoveredVia: via, httpStatus: null, kind: null, urlCount: 0, sample: [], offsite: 0, invalidLastmod: 0, invalidLocs: 0, lastmodCount: 0, childFetched: null, children: 0 };
  let last: SitemapData = empty;

  for (const url of candidates) {
    const out = await tryFetch(c, url, { maxBytes: HTTP_LIMITS.maxSitemapBytes, accept: 'application/xml,text/xml,*/*;q=0.5' });
    if (out.ok === false) {
      last = { ...empty, url, status: 'missing', note: `${out.error.code}: ${out.error.message}` };
      continue;
    }
    const res = out.res;
    if (res.status !== 200) {
      last = { ...empty, url, httpStatus: res.status, note: `GET ${url} → ${res.status}` };
      continue;
    }
    const parsed = parseSitemap(res.body, { maxStore: 100 });
    if (parsed.kind === 'invalid') {
      last = { ...empty, url, status: 'invalid', httpStatus: res.status, kind: 'invalid', note: looksLikeHtml(res.body) ? 'the response is an HTML page, not XML' : 'no <urlset> or <sitemapindex> element found' };
      continue;
    }
    let urlCount = parsed.urlCount;
    let sample = parsed.urls.map((u) => u.loc);
    let childFetched: string | null = null;
    let invalidLastmod = parsed.invalidLastmod;
    let invalidLocs = parsed.invalidLocs;
    let lastmodCount = parsed.lastmodCount;
    const firstChild = parsed.kind === 'index' ? parsed.sitemaps.find((u) => isInternalUrl(cp.startUrl, u)) : undefined;
    if (firstChild) {
      const child = await tryFetch(c, firstChild, { maxBytes: HTTP_LIMITS.maxSitemapBytes, accept: 'application/xml,text/xml,*/*;q=0.5' });
      if (child.ok && child.res.status === 200) {
        const cp2 = parseSitemap(child.res.body, { maxStore: 100 });
        if (cp2.kind === 'urlset') {
          childFetched = firstChild;
          urlCount = cp2.urlCount;
          sample = cp2.urls.map((u) => u.loc);
          invalidLastmod += cp2.invalidLastmod;
          invalidLocs += cp2.invalidLocs;
          lastmodCount += cp2.lastmodCount;
        }
      }
    }
    const offsite = sample.filter((s) => !isInternalUrl(cp.startUrl, s)).length;
    last = {
      status: 'found', url, discoveredVia: via, httpStatus: res.status, kind: parsed.kind, urlCount, sample, offsite, invalidLastmod, invalidLocs, lastmodCount, childFetched,
      children: parsed.kind === 'index' ? parsed.sitemaps.length : 0,
    };
    break;
  }
  cp.site.sitemap = last;
  if (last.status === 'found') {
    c.emit('sitemap', 'ok', `Sitemap processed — ${last.kind === 'index' ? `index of ${plural(last.children, 'sitemap')}${last.childFetched ? ' (first sampled)' : ''}, ` : ''}${plural(last.urlCount, 'URL')}`, { url: last.url, kind: last.kind, urls: last.urlCount, offsiteSample: last.offsite, invalidLastmod: last.invalidLastmod });
  } else if (last.status === 'invalid') {
    c.emit('sitemap', 'warn', `A sitemap URL exists but is not valid XML sitemap content (${last.note ?? 'unknown format'})`, { url: last.url });
  } else {
    c.emit('sitemap', 'warn', 'No sitemap found in robots.txt or at /sitemap.xml', { tried: candidates });
  }
}

export async function taskLlms(c: StepCtx): Promise<void> {
  const url = siteUrl(c.cp, '/llms.txt');
  c.emit('llms', 'running', 'Looking for /llms.txt (optional)…');
  const out = await tryFetch(c, url, { maxBytes: HTTP_LIMITS.maxTextProbeBytes, accept: 'text/plain,text/markdown,*/*;q=0.5' });
  if (out.ok && out.res.status === 200 && !looksLikeHtml(out.res.body) && out.res.bodySkipped !== 'not_text' && out.res.bytes > 0) {
    c.cp.site.llms = { status: 'found', url, httpStatus: 200, bytes: out.res.bytes };
    c.emit('llms', 'ok', `/llms.txt found (${formatBytes(out.res.bytes)}) — optional convention`, { url });
  } else {
    c.cp.site.llms = { status: 'missing', url, httpStatus: out.ok ? out.res.status : null, bytes: 0 };
    c.emit('llms', 'info', '/llms.txt not found — this optional file is not required and barely affects the score', { url });
  }
}

export async function taskHttpRedirect(c: StepCtx): Promise<void> {
  const { cp } = c;
  const start = cp.pages.find((p) => p.via === 'start');
  if (!start || start.error) {
    cp.site.httpRedirect = { tested: false, status: null, finalUrl: null, skippedReason: 'The start page was not fetched.' };
    return;
  }
  c.emit('connect', 'running', 'Checking whether http:// redirects to https://…');
  const startedHttp = cp.startUrl.startsWith('http://');
  if (startedHttp) {
    const first = start.hops[0];
    cp.site.httpRedirect = { tested: true, status: first?.status ?? start.status, finalUrl: start.finalUrl };
    const ok = start.finalUrl.startsWith('https://');
    c.emit('connect', ok ? 'ok' : 'warn', ok ? 'The http:// URL redirects to https://' : 'The http:// URL is served over plain HTTP without redirecting', { finalUrl: start.finalUrl });
    return;
  }
  const httpUrl = new URL(start.finalUrl);
  httpUrl.protocol = 'http:';
  const v = validateTargetUrl(httpUrl.href, { allowOrigins: c.deps.allowOrigins });
  if (v.ok === false) {
    cp.site.httpRedirect = { tested: false, status: null, finalUrl: null, skippedReason: `The http:// variant is not scannable (${v.code}).` };
    c.emit('connect', 'info', 'Skipped the http:// redirect probe (variant is not scannable)');
    return;
  }
  const out = await tryFetch(c, v.normalized, { method: 'HEAD', accept: '*/*' });
  if (out.ok === false) {
    cp.site.httpRedirect = { tested: true, status: null, finalUrl: null, error: `${out.error.code}: ${out.error.message}` };
    c.emit('connect', 'warn', `http:// (port 80) did not answer — ${out.error.code}`, { code: out.error.code });
    return;
  }
  cp.site.httpRedirect = { tested: true, status: out.res.hops[0]?.status ?? out.res.status, finalUrl: out.res.finalUrl };
  const ok = out.res.finalUrl.startsWith('https://');
  c.emit('connect', ok ? 'ok' : 'warn', ok ? `http:// redirects to https:// (${out.res.hops[0]?.status ?? ''})` : 'http:// is served without redirecting to https://', { finalUrl: out.res.finalUrl, status: out.res.status });
}

export async function taskSoft404(c: StepCtx): Promise<void> {
  const { cp } = c;
  const token = cp.scanId.replace(/[^a-z0-9]/gi, '').slice(0, 10).toLowerCase() || 'probe';
  const url = siteUrl(cp, `/webdoc-404-check-${token}`);
  c.emit('crawl', 'running', 'Probing how the site handles non-existent URLs…');
  const out = await tryFetch(c, url, { method: 'GET', skipBody: true, accept: '*/*' });
  if (out.ok === false) {
    cp.site.soft404 = { tested: true, probeUrl: url, status: null, hops: out.error.hops.length, finalUrl: null, error: out.error.code };
    c.emit('crawl', 'warn', `Not-found probe failed — ${out.error.code}`);
    return;
  }
  cp.site.soft404 = { tested: true, probeUrl: url, status: out.res.status, hops: out.res.hops.length, finalUrl: out.res.finalUrl };
  const good = out.res.status === 404 || out.res.status === 410;
  c.emit('crawl', good ? 'ok' : 'warn', good ? `Missing pages correctly return HTTP ${out.res.status}` : `A non-existent URL returned HTTP ${out.res.status}${out.res.hops.length ? ' after a redirect' : ''} instead of 404`, { url, status: out.res.status });
}

