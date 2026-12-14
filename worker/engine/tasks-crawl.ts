import { HTTP_LIMITS, MODE_LIMITS, STEP_LIMITS } from '../../shared/constants.js';
import { cleanText, formatBytes, pathOf, plural } from '../../shared/text.js';
import { isInternalUrl } from '../security/url.js';
import { fixedMs, parseCap, pool, probe, tryFetch, urlKey, type StepCtx } from './context.js';
import { failedDigest, internalLinkTargets, isCrawlablePath, makeDigest } from './digest.js';
import { extractPageFacts, type PageFacts } from './html.js';
import { evaluateRobots } from './robots.js';
import type { Checkpoint, LinkCheck, ProbeResult, QueueItem } from './types.js';

/** Code and wording used when a step is skipped because earlier attempts at it never finished. */
export const STEP_INCOMPLETE = 'step_incomplete';
export const STEP_INCOMPLETE_MESSAGE = "earlier attempts at this step did not finish (it probably exceeded the hosting platform's per-request limits)";

const MAX_QUEUE = 200;
const MAX_SEEN = 600;
const MAX_LINK_REFS = 400;
const MAX_ROBOTS_BLOCKED = 30;

export function markSeen(cp: Checkpoint, url: string): boolean {
  const key = urlKey(url);
  if (cp.seen.includes(key)) return false;
  if (cp.seen.length < MAX_SEEN) cp.seen.push(key);
  return true;
}

/** Records internal link targets of a page (for broken-link checks) and queues undiscovered ones for crawling. */
export function recordLinks(cp: Checkpoint, facts: PageFacts, pageUrl: string, depth: number): void {
  const limits = MODE_LIMITS[cp.mode];
  const seen = new Set(cp.seen);
  for (const target of internalLinkTargets(facts, pageUrl)) {
    const ref = cp.linkRefs[target] ?? (Object.keys(cp.linkRefs).length < MAX_LINK_REFS ? (cp.linkRefs[target] = { n: 0, from: [] }) : null);
    if (ref) {
      ref.n += 1;
      if (ref.from.length < 3 && !ref.from.includes(pageUrl)) ref.from.push(pageUrl);
    }
    const key = urlKey(target);
    if (seen.has(key) || depth >= limits.maxDepth || !isCrawlablePath(target)) continue;
    if (cp.queue.length >= MAX_QUEUE) continue;
    seen.add(key);
    if (cp.seen.length < MAX_SEEN) cp.seen.push(key);
    cp.queue.push({ url: target, depth: depth + 1, via: 'link' });
  }
}

function seedFromSitemap(cp: Checkpoint): number {
  const limits = MODE_LIMITS[cp.mode];
  if (limits.maxDepth < 1) return 0;
  let added = 0;
  const seen = new Set(cp.seen);
  for (const loc of cp.site.sitemap.sample) {
    if (cp.queue.length >= limits.maxPages - 1) break;
    const key = urlKey(loc);
    if (seen.has(key) || !isInternalUrl(cp.startUrl, loc) || !isCrawlablePath(loc)) continue;
    seen.add(key);
    if (cp.seen.length < MAX_SEEN) cp.seen.push(key);
    cp.queue.push({ url: loc, depth: 1, via: 'sitemap' });
    added++;
  }
  return added;
}

const requestsLeft = (c: StepCtx): number => c.limits.maxRequests - c.cp.counters.requests - c.budget.used;

function limitHit(c: StepCtx, reason: string): void {
  if (!c.cp.limitsHit.includes(reason)) c.cp.limitsHit.push(reason);
}

/** Ends the crawl phase and tells the user what was skipped and why (robots.txt rules, limits). */
function finishCrawl(c: StepCtx): void {
  const { cp } = c;
  cp.plan = cp.plan.filter((t) => t !== 'pages');
  const blocked = cp.robotsBlocked.length;
  const limited = cp.limitsHit.length > 0;
  c.emit(
    'crawl',
    limited || blocked ? 'warn' : 'ok',
    `Crawl finished: ${plural(cp.counters.pagesFetched + 1, 'page')} examined${blocked ? `, ${plural(blocked, 'URL')} skipped because robots.txt disallows them (${cp.robotsBlocked.slice(0, 2).join(', ')})` : ''}${limited ? ', stopped by a scan limit' : ''}`,
    { robotsBlocked: cp.robotsBlocked.slice(0, 10), limitsHit: cp.limitsHit },
  );
}

export async function taskPages(c: StepCtx): Promise<void> {
  const { cp, limits } = c;
  if (!cp.sitemapSeeded) {
    cp.sitemapSeeded = true;
    const added = seedFromSitemap(cp);
    if (added > 0) c.emit('crawl', 'info', `Added ${plural(added, 'URL')} from the sitemap to the crawl queue (internal links alone found too few pages)`);
  }
  const robots = cp.site.robots.parsed;
  const batch: QueueItem[] = [];
  while (batch.length < STEP_LIMITS.maxPagesPerStep && cp.queue.length > 0) {
    if (cp.counters.pagesFetched + 1 + batch.length >= limits.maxPages) {
      limitHit(c, `Page limit reached (${limits.maxPages} pages); ${plural(cp.queue.length, 'discovered URL')} not examined.`);
      cp.queue = [];
      break;
    }
    if (requestsLeft(c) - batch.length * 2 < 6) {
      limitHit(c, `Request budget reached (${limits.maxRequests} requests); ${plural(cp.queue.length, 'discovered URL')} not examined.`);
      cp.queue = [];
      break;
    }
    const item = cp.queue.shift() as QueueItem;
    if (robots && !evaluateRobots(robots, 'webdocbot', item.url).allowed) {
      if (cp.robotsBlocked.length < MAX_ROBOTS_BLOCKED) cp.robotsBlocked.push(pathOf(item.url));
      continue;
    }
    batch.push(item);
  }

  if (batch.length === 0) {
    finishCrawl(c);
    return;
  }

  if (c.level >= 2) {
    // Earlier attempts at this page never completed (a hosting-platform limit or crash). Record it as not analysed and move on.
    limitHit(c, `${plural(batch.length, 'page')} skipped: ${STEP_INCOMPLETE_MESSAGE}.`);
    for (const item of batch) {
      cp.counters.pagesFetched += 1;
      cp.pages.push(failedDigest(item.url, item.depth, item.via, STEP_INCOMPLETE, STEP_INCOMPLETE_MESSAGE));
      c.emit('crawl', 'warn', `${pathOf(item.url)} was skipped — ${STEP_INCOMPLETE_MESSAGE}`, { url: item.url, code: STEP_INCOMPLETE });
    }
    if (cp.queue.length === 0) finishCrawl(c);
    return;
  }

  const delayMs = Math.min(Math.round((cp.site.robots.crawlDelaySec ?? 0) * 1000), HTTP_LIMITS.maxCrawlDelayMs);
  const concurrency = delayMs > 0 ? 1 : STEP_LIMITS.maxPagesPerStep;

  const started = new Set<QueueItem>();
  await pool(c, batch, concurrency, async (item) => {
    started.add(item);
    if (delayMs > 0) await c.deps.sleep(delayMs);
    const path = pathOf(item.url);
    c.emit('crawl', 'running', `Inspecting ${path} (depth ${item.depth})…`);
    const out = await tryFetch(c, item.url, { maxBytes: HTTP_LIMITS.maxHtmlBytes });
    cp.counters.pagesFetched += 1;
    if (out.ok === false) {
      cp.pages.push(failedDigest(item.url, item.depth, item.via, out.error.code, out.error.message, out.error.hops));
      c.emit('crawl', 'error', `${path} — ${out.error.code}: ${cleanText(out.error.message, 120)}`, { url: item.url, code: out.error.code });
      return;
    }
    const res = out.res;
    markSeen(cp, res.finalUrl);
    if (!isInternalUrl(cp.startUrl, res.finalUrl)) {
      cp.pages.push(failedDigest(item.url, item.depth, item.via, 'external_redirect', `Redirects to another site (${new URL(res.finalUrl).host})`, res.hops));
      c.emit('crawl', 'warn', `${path} redirects to another site and was not analysed`, { url: item.url, finalUrl: res.finalUrl });
      return;
    }
    const isHtml = /html|xhtml/i.test(res.contentType) || (res.contentType === '' && res.body.trimStart().startsWith('<'));
    const facts = isHtml && res.status >= 200 && res.status < 300 ? extractPageFacts(res.body, res.finalUrl, parseCap(c)) : null;
    const digest = makeDigest({ url: item.url, depth: item.depth, via: item.via, res, facts });
    cp.pages.push(digest);
    if (facts) recordLinks(cp, facts, res.finalUrl, item.depth);
    const ev = { url: res.finalUrl, status: res.status, bytes: res.bytes, elapsedMs: res.elapsedMs, depth: item.depth, via: item.via, title: facts?.title ?? null, h1Count: facts?.h1Count ?? null, words: facts?.text.words ?? null, internalLinks: digest.internalLinks };
    if (digest.ok && facts) {
      c.emit('crawl', 'ok', `${path} — HTTP ${res.status} · ${fixedMs(res.elapsedMs)} · title ${facts.title ? '✓' : '✗'} · description ${facts.description ? '✓' : '✗'} · h1 ${facts.h1Count} · ${facts.text.words} words · ${plural(digest.internalLinks, 'internal link')}`, ev);
    } else if (digest.ok) {
      c.emit('crawl', 'info', `${path} — HTTP ${res.status} · ${res.contentType.split(';')[0] || 'non-HTML'} (${formatBytes(res.bytes)}, not analysed as a page)`, ev);
    } else {
      c.emit('crawl', 'error', `${path} — HTTP ${res.status}`, ev);
    }
  });

  // Pages the step deadline kept us from starting go back to the front of the queue for the next step.
  const notStarted = batch.filter((item) => !started.has(item));
  if (notStarted.length > 0) cp.queue.unshift(...notStarted);
  if (cp.queue.length === 0) finishCrawl(c);
}

export async function taskLinks(c: StepCtx): Promise<void> {
  const { cp, limits } = c;
  const fetched = new Set(cp.pages.flatMap((p) => [urlKey(p.url), urlKey(p.finalUrl)]));
  const checked = new Set(cp.linkChecks.map((l) => l.url));
  const robots = cp.site.robots.parsed;
  const room = limits.maxLinkChecks - cp.linkChecks.length;
  const candidates = Object.entries(cp.linkRefs)
    .filter(([url]) => !fetched.has(urlKey(url)) && !checked.has(url))
    .sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]));

  const batch: Array<[string, { n: number; from: string[] }]> = [];
  for (const cand of candidates) {
    if (batch.length >= Math.min(room, STEP_LIMITS.maxLinkChecksPerStep)) break;
    if (robots && !evaluateRobots(robots, 'webdocbot', cand[0]).allowed) continue;
    batch.push(cand);
  }
  if (batch.length === 0 || requestsLeft(c) < batch.length + 3) {
    if (batch.length > 0) limitHit(c, `Request budget reached; ${plural(candidates.length, 'internal link')} not verified.`);
    cp.plan = cp.plan.filter((t) => t !== 'links');
    c.emit('links', 'ok', cp.linkChecks.length ? `Link verification finished — ${plural(cp.linkChecks.length, 'internal link')} checked` : 'No additional internal links to verify');
    return;
  }

  if (c.level >= 2) {
    limitHit(c, `${plural(batch.length, 'internal link')} not verified: ${STEP_INCOMPLETE_MESSAGE}.`);
    for (const [url, ref] of batch) cp.linkChecks.push({ url, status: 0, finalUrl: url, hops: 0, error: STEP_INCOMPLETE, refs: ref.n, from: ref.from });
    c.emit('links', 'warn', `${plural(batch.length, 'internal link')} could not be verified — ${STEP_INCOMPLETE_MESSAGE}`, { code: STEP_INCOMPLETE });
    return;
  }

  c.emit('links', 'running', `Verifying ${plural(batch.length, 'internal link')}…`);
  const results = (await pool(c, batch, HTTP_LIMITS.concurrency, async ([url, ref]): Promise<LinkCheck> => ({ ...(await probe(c, url)), refs: ref.n, from: ref.from }))).filter((r): r is LinkCheck => r !== undefined);
  cp.linkChecks.push(...results);
  const broken = results.filter((r) => r.status >= 400);
  const redirected = results.filter((r) => r.hops > 0 && r.status > 0 && r.status < 400);
  const unknown = results.filter((r) => r.status === 0);
  const okCount = results.length - broken.length - unknown.length;
  const status = broken.length ? 'warn' : 'ok';
  c.emit('links', status, `${okCount} OK${broken.length ? ` · ${broken.length} broken` : ''}${redirected.length ? ` · ${redirected.length} redirected` : ''}${unknown.length ? ` · ${unknown.length} unverifiable` : ''}`, {
    broken: broken.slice(0, 8).map((b) => ({ url: b.url, status: b.status, linkedFrom: b.from.slice(0, 2) })),
    redirected: redirected.slice(0, 5).map((r) => ({ url: r.url, to: r.finalUrl })),
  });

  const remaining = candidates.length - results.length;
  if (remaining <= 0 || cp.linkChecks.length >= limits.maxLinkChecks) {
    if (remaining > 0) limitHit(c, `Link-check limit reached (${limits.maxLinkChecks}); ${plural(remaining, 'internal link')} not verified.`);
    cp.plan = cp.plan.filter((t) => t !== 'links');
  }
}

export async function taskExtras(c: StepCtx): Promise<void> {
  const { cp } = c;
  const fetched = new Set(cp.pages.flatMap((p) => [urlKey(p.url), urlKey(p.finalUrl)]));
  const sm = cp.site.sitemap;
  const sampleUrls: string[] = [];
  if (sm.status === 'found') {
    const pool0 = sm.sample.filter((u) => !fetched.has(urlKey(u)));
    const step = Math.max(1, Math.floor(pool0.length / 5));
    for (let i = 0; i < pool0.length && sampleUrls.length < 5; i += step) sampleUrls.push(pool0[i] as string);
  }
  const canon = new Set<string>();
  for (const p of cp.pages) {
    const f = p.facts;
    if (p.ok === false || !f || f.canonicalCount !== 1 || !f.canonical) continue;
    const k = urlKey(f.canonical);
    if (k === urlKey(p.finalUrl) || fetched.has(k) || !isInternalUrl(cp.startUrl, f.canonical)) continue;
    if (canon.size < 5) canon.add(f.canonical);
  }
  const total = sampleUrls.length + canon.size;
  if (total === 0 || requestsLeft(c) < total + 3) {
    if (total > 0) limitHit(c, 'Request budget reached; sitemap and canonical targets were not verified.');
    return;
  }
  c.emit('links', 'running', `Verifying ${plural(sampleUrls.length, 'sitemap URL')} and ${plural(canon.size, 'canonical target')}…`);
  const defined = (rs: Array<ProbeResult | undefined>): ProbeResult[] => rs.filter((r): r is ProbeResult => r !== undefined);
  const sm1 = defined(await pool(c, sampleUrls, HTTP_LIMITS.concurrency, (u) => probe(c, u)));
  const cn1 = defined(await pool(c, [...canon], HTTP_LIMITS.concurrency, (u) => probe(c, u)));
  cp.site.sitemapProbes = sm1;
  cp.site.canonicalProbes = cn1;
  const bad = [...sm1, ...cn1].filter((p) => p.status >= 400);
  c.emit('links', bad.length ? 'warn' : 'ok', bad.length ? `${plural(bad.length, 'sitemap/canonical target')} returned an error` : `${total} sitemap/canonical targets verified`, { errors: bad.map((b) => ({ url: b.url, status: b.status })).slice(0, 6) });
}
