import { comparableUrl, formatDuration, pathOf, plural } from '../../../shared/text.js';
import { isInternalUrl } from '../../security/url.js';
import { evaluateRobots } from '../robots.js';
import { parseXRobotsTag, detectTechnologies } from '../digest.js';
import { ev, htmlPages, isStart, notApplicable, notTested, pageCheck, startPage, startPageProblem, type AuditContext, type Outcome } from './helpers.js';

type CheckFn = (ctx: AuditContext) => Outcome;

const ERROR_TEXT: Record<string, string> = {
  dns_not_found: 'The domain name does not resolve in DNS.',
  dns_unavailable: 'DNS could not be queried, so the destination could not be verified as safe.',
  timeout: 'The server did not answer in time.',
  network_error: 'The connection failed (server refused or dropped it).',
  blocked_target: 'FRISQ refused to connect because the destination is private, reserved or not allowed.',
  too_many_redirects: 'The redirect chain is too long.',
  redirect_loop: 'The URL redirects in a loop.',
  bad_redirect: 'A redirect pointed at an invalid URL.',
  invalid_url: 'The URL is not valid.',
  budget_exhausted: 'The request budget was exhausted before the page could be fetched.',
};

const hopLines = (hops: Array<{ status: number; from: string; to: string }>): string[] => hops.map((h) => `${h.status} ${ev(h.from, 120)} → ${ev(h.to, 120)}`);

// ──────────────────────────── Crawlability ────────────────────────────

const reachable: CheckFn = (ctx) => {
  const s = startPage(ctx);
  if (!s) return notTested('The start page was not fetched.');
  if (s.error) {
    return {
      status: 'failed',
      explanation: `${ERROR_TEXT[s.error.code] ?? 'The start URL could not be fetched.'} (${s.error.code})`,
      evidence: [ev(`GET ${s.url} → ${s.error.code}: ${s.error.message}`)],
      affected: [s.url],
      affectedCount: 1,
      examined: 1,
    };
  }
  const line = `GET ${ev(s.url, 140)} → ${s.status} in ${formatDuration(s.elapsedMs)}${s.finalUrl !== s.url ? ` (final: ${ev(s.finalUrl, 140)})` : ''}`;
  if (s.ok && s.isHtml) return { status: 'passed', explanation: `The start URL responded with HTTP ${s.status} and an HTML document.`, evidence: [line], examined: 1 };
  if (s.ok) {
    return { status: 'warning', explanation: `The start URL responded with HTTP ${s.status} but the content type is "${s.contentType || 'unknown'}", not HTML, so page-level checks could not run.`, evidence: [line], affected: [s.finalUrl], affectedCount: 1, examined: 1 };
  }
  const hint =
    s.status === 401 || s.status === 403 || s.status === 429
      ? ' The site may be blocking automated requests (WAF, bot protection or rate limiting).'
      : s.status >= 500
        ? ' This is a server-side error.'
        : s.status === 404 || s.status === 410
          ? ' The page does not exist at this address.'
          : '';
  return { status: 'failed', explanation: `The start URL returned HTTP ${s.status}.${hint}`, evidence: [line], affected: [s.finalUrl], affectedCount: 1, examined: 1 };
};

const redirects: CheckFn = (ctx) => {
  const s = startPage(ctx);
  if (!s) return notTested('The start page was not fetched.');
  if (s.error && s.error.code !== 'too_many_redirects' && s.error.code !== 'redirect_loop') return notTested('The start URL could not be reached, so redirects could not be assessed.');
  if (s.error) {
    return { status: 'failed', explanation: `${ERROR_TEXT[s.error.code]} Crawlers give up on long or looping redirect chains.`, evidence: [ev(s.error.message), ...hopLines(s.hops)], affected: [s.url], affectedCount: 1, examined: 1 };
  }
  const n = s.hops.length;
  const evidence = n ? hopLines(s.hops) : ['No redirects were needed.'];
  const crossHost = s.hops.some((h) => !isInternalUrl(h.from, h.to));
  const note = crossHost ? ' The chain leaves the original host.' : '';
  if (n <= 1) return { status: 'passed', explanation: n === 0 ? 'The start URL answers directly without redirects.' : 'The start URL needs one redirect to reach the final page.', evidence, examined: 1 };
  if (n === 2) return { status: 'warning', explanation: `The start URL needs ${n} redirects before the final page.${note} Collapse them into one.`, evidence, affected: [s.url], affectedCount: 1, examined: 1 };
  return { status: 'failed', explanation: `The start URL needs ${n} redirects before the final page.${note} Long chains slow users and may be abandoned by crawlers.`, evidence, affected: [s.url], affectedCount: 1, examined: 1 };
};

const robotsTxt: CheckFn = (ctx) => {
  const r = ctx.site.robots;
  const url = r.url;
  switch (r.status) {
    case 'not_tested':
      return notTested(r.note ?? 'robots.txt was not retrieved.');
    case 'found': {
      const lines = [`GET ${ev(url, 140)} → ${r.httpStatus} (${r.bytes} bytes, ${r.groupCount} groups, ${plural(r.sitemaps.length, 'sitemap')})`];
      if (r.invalidLines > 0) {
        lines.push(`${plural(r.invalidLines, 'line')} could not be parsed as valid robots.txt directives.`);
        return { status: 'warning', explanation: `robots.txt exists but contains ${plural(r.invalidLines, 'malformed line')}.`, evidence: lines, affected: [url], affectedCount: 1, examined: 1 };
      }
      if (r.truncated) lines.push('Only the first 2,000 rules were analysed.');
      return { status: 'passed', explanation: 'robots.txt exists and is well-formed.', evidence: lines, examined: 1 };
    }
    case 'missing':
      return { status: 'warning', explanation: `No robots.txt was found (HTTP ${r.httpStatus}). Crawlers assume everything may be crawled, but you cannot declare a sitemap or crawl rules.`, evidence: [`GET ${ev(url, 140)} → ${r.httpStatus}`], affected: [url], affectedCount: 1, examined: 1 };
    case 'invalid':
      return { status: 'warning', explanation: 'The robots.txt URL answered, but the content is not a plain-text robots file (it looks like HTML or another format).', evidence: [`GET ${ev(url, 140)} → ${r.httpStatus} (${r.contentType || 'no content type'})`], affected: [url], affectedCount: 1, examined: 1 };
    case 'unreachable':
      return { status: 'failed', explanation: `robots.txt could not be retrieved reliably${r.httpStatus ? ` (HTTP ${r.httpStatus})` : ''}. Server errors on robots.txt can make crawlers pause crawling the whole site.`, evidence: [ev(r.note ?? `GET ${url} failed`)], affected: [url], affectedCount: 1, examined: 1 };
  }
};

const robotsAllows: CheckFn = (ctx) => {
  const r = ctx.site.robots;
  const s = startPage(ctx);
  if (r.status === 'unreachable' || r.status === 'not_tested') return notTested('robots.txt could not be retrieved, so crawler access cannot be determined.');
  if (!s || s.error) return notTested('The start page was not fetched.');
  if (!r.parsed || r.status === 'missing' || r.status === 'invalid') {
    return { status: 'passed', explanation: 'There is no usable robots.txt, so no crawler is blocked.', evidence: [`robots.txt status: ${r.status}`], examined: 1 };
  }
  const agents = ['*', 'googlebot'];
  const blocked = agents
    .map((a) => ({ a, d: evaluateRobots(r.parsed!, a, s.finalUrl) }))
    .filter((x) => !x.d.allowed);
  if (blocked.length) {
    return {
      status: 'failed',
      explanation: `robots.txt blocks ${blocked.map((b) => (b.a === '*' ? 'all crawlers' : 'Googlebot')).join(' and ')} from the start URL.`,
      evidence: blocked.map((b) => `User-agent ${b.a === '*' ? '*' : 'Googlebot'}: ${b.d.rule ? `${b.d.rule.type === 'disallow' ? 'Disallow' : 'Allow'}: ${b.d.rule.path} (line ${b.d.rule.line})` : 'blocked'} matches ${ev(pathOf(s.finalUrl), 100)}`),
      affected: [s.finalUrl],
      affectedCount: 1,
      examined: 1,
    };
  }
  return { status: 'passed', explanation: 'robots.txt allows generic crawlers and Googlebot to fetch the start URL.', evidence: [`Checked user-agents: *, Googlebot against ${ev(pathOf(s.finalUrl), 100)}`], examined: 1 };
};

const sitemap: CheckFn = (ctx) => {
  const sm = ctx.site.sitemap;
  if (sm.status === 'not_tested') return notTested(sm.note ?? 'The sitemap was not retrieved.');
  if (sm.status === 'missing') {
    return { status: 'warning', explanation: 'No XML sitemap was found in robots.txt or at /sitemap.xml.', evidence: [ev(sm.note ?? `Checked ${sm.url ?? '/sitemap.xml'}`)], affected: sm.url ? [sm.url] : [], affectedCount: 1, examined: 1 };
  }
  if (sm.status === 'invalid') {
    return { status: 'failed', explanation: 'A sitemap URL exists but its content is not a valid XML sitemap.', evidence: [`GET ${ev(sm.url ?? '', 140)} → ${sm.httpStatus} (${ev(sm.note ?? 'no <urlset> or <sitemapindex> found', 120)})`], affected: sm.url ? [sm.url] : [], affectedCount: 1, examined: 1 };
  }
  const ev1 = `${ev(sm.url ?? '', 140)} — ${sm.kind === 'index' ? 'sitemap index' : 'urlset'}, ${plural(sm.urlCount, 'URL')}, discovered via ${sm.discoveredVia === 'robots' ? 'robots.txt' : '/sitemap.xml'}`;
  if (sm.urlCount === 0) return { status: 'warning', explanation: 'The sitemap is valid XML but lists no URLs.', evidence: [ev1], affected: sm.url ? [sm.url] : [], affectedCount: 1, examined: 1 };
  return { status: 'passed', explanation: `A valid sitemap lists ${plural(sm.urlCount, 'URL')}.`, evidence: [ev1], examined: 1 };
};

function searchOf(url: string): string {
  try {
    return new URL(url).search;
  } catch {
    return '';
  }
}

const sitemapHealth: CheckFn = (ctx) => {
  const sm = ctx.site.sitemap;
  if (sm.status === 'missing' || sm.status === 'invalid') return notApplicable('There is no valid sitemap to assess.');
  if (sm.status === 'not_tested') return notTested('The sitemap was not retrieved.');
  // Sitemap entries that were crawled as pages already have a known status; the rest were probed separately.
  const crawled = new Map(ctx.pages.filter((p) => p.via !== 'start').flatMap((p) => [[comparableUrl(p.url) + searchOf(p.url), p] as const]));
  const known = sm.sample.flatMap((loc) => {
    const p = crawled.get(comparableUrl(loc) + searchOf(loc));
    return p ? [{ url: loc, status: p.status, finalUrl: p.finalUrl, hops: p.hops.length, ...(p.error ? { error: p.error.code } : {}) }] : [];
  });
  const probes = [...known, ...ctx.site.sitemapProbes];
  const problems: string[] = [];
  const affected: string[] = [];
  let status: 'passed' | 'warning' | 'failed' = 'passed';
  for (const p of probes) {
    if (p.error) continue;
    if (p.status >= 400) {
      status = 'failed';
      problems.push(`${p.status} ${ev(p.url, 140)}`);
      affected.push(p.url);
    } else if (p.hops > 0) {
      if (status !== 'failed') status = 'warning';
      problems.push(`redirects (${p.hops}) ${ev(p.url, 140)} → ${ev(p.finalUrl, 100)}`);
      affected.push(p.url);
    }
  }
  if (sm.offsite > 0) {
    if (status === 'passed') status = 'warning';
    problems.push(`${plural(sm.offsite, 'sampled sitemap entry', 'sampled sitemap entries')} point to a different host`);
  }
  if (sm.invalidLastmod > 0) {
    if (status === 'passed') status = 'warning';
    problems.push(`${plural(sm.invalidLastmod, 'lastmod value')} not in W3C date format`);
  }
  if (sm.invalidLocs > 0) {
    if (status === 'passed') status = 'warning';
    problems.push(`${plural(sm.invalidLocs, 'entry', 'entries')} with an invalid <loc>`);
  }
  if (probes.length === 0 && problems.length === 0) return notTested('No sitemap URLs were probed (none available outside the crawled pages).');
  const checked = probes.filter((p) => !p.error).length;
  if (problems.length === 0) return { status: 'passed', explanation: `${plural(checked, 'sampled sitemap URL')} answered with HTTP 200 and the sitemap values look valid.`, evidence: probes.slice(0, 5).map((p) => `${p.status} ${ev(p.url, 140)}`), examined: checked };
  return {
    status,
    explanation: `${plural(problems.length, 'problem')} found in the sitemap sample.`,
    evidence: problems.slice(0, 8),
    affected: affected.slice(0, 10),
    affectedCount: affected.length || problems.length,
    examined: Math.max(checked, 1),
    credit: status === 'failed' ? 0 : 0.5,
  };
};

interface LinkIssue {
  url: string;
  status: number;
  from: string[];
  hops: number;
  finalUrl: string;
  error?: string;
}

function allLinkResults(ctx: AuditContext): LinkIssue[] {
  const out: LinkIssue[] = [];
  const seen = new Set<string>();
  // Crawled non-start pages are link targets too (their status is already known).
  for (const p of ctx.pages) {
    if (isStart(p) || p.via !== 'link') continue;
    seen.add(p.url);
    out.push({ url: p.url, status: p.status, from: [], hops: p.hops.length, finalUrl: p.finalUrl, ...(p.error ? { error: p.error.code } : {}) });
  }
  for (const c of ctx.linkChecks) {
    if (seen.has(c.url)) continue;
    out.push({ url: c.url, status: c.status, from: c.from, hops: c.hops, finalUrl: c.finalUrl, ...(c.error ? { error: c.error } : {}) });
  }
  return out;
}

const brokenLinks: CheckFn = (ctx) => {
  const results = allLinkResults(ctx);
  if (results.length === 0) return notApplicable('No internal links to other pages were found on the examined pages.');
  const unknown = results.filter((r) => r.status === 0 && r.error && r.error !== 'dns_not_found');
  const checked = results.filter((r) => !unknown.includes(r));
  const broken = checked.filter((r) => r.status >= 400 || (r.status === 0 && r.error === 'dns_not_found'));
  const unknownNote = unknown.length ? [`${plural(unknown.length, 'link')} could not be verified (timeouts/connection errors) and were not counted as broken.`] : [];
  if (checked.length === 0) return notTested('None of the internal links could be verified (timeouts or connection errors).');
  if (broken.length === 0) {
    return { status: 'passed', explanation: `All ${plural(checked.length, 'internal link')} verified returned a working response.`, evidence: [`Verified ${checked.length} internal link targets.`, ...unknownNote], examined: checked.length };
  }
  const share = broken.length / checked.length;
  return {
    status: 'failed',
    explanation: `${plural(broken.length, 'internal link')} out of ${checked.length} checked return an error status.`,
    evidence: [...broken.slice(0, 7).map((b) => `${b.status || 'ERR'} ${ev(b.url, 140)}${b.from.length ? ` ← linked from ${ev(pathOf(b.from[0] ?? ''), 80)}` : ''}`), ...unknownNote],
    affected: broken.slice(0, 10).map((b) => b.url),
    affectedCount: broken.length,
    examined: checked.length,
    credit: Math.max(0, 1 - share * 2),
    severity: share >= 0.1 || broken.length >= 5 ? 'high' : 'medium',
  };
};

const redirectedLinks: CheckFn = (ctx) => {
  const results = allLinkResults(ctx).filter((r) => r.status > 0 || r.error);
  if (results.length === 0) return notApplicable('No internal link targets were checked.');
  const red = results.filter((r) => r.hops > 0 && r.status < 400 && r.status > 0);
  if (red.length === 0) return { status: 'passed', explanation: 'None of the checked internal links needed a redirect.', evidence: [`Checked ${results.length} link targets.`], examined: results.length };
  return {
    status: 'warning',
    explanation: `${plural(red.length, 'internal link')} point to URLs that redirect elsewhere.`,
    evidence: red.slice(0, 6).map((r) => `${ev(r.url, 120)} → ${ev(r.finalUrl, 120)}`),
    affected: red.slice(0, 10).map((r) => r.url),
    affectedCount: red.length,
    examined: results.length,
    credit: Math.max(0, 1 - red.length / results.length),
  };
};

const internalLinking: CheckFn = (ctx) => {
  const pages = htmlPages(ctx);
  if (pages.length === 0) return notTested(startPageProblem(ctx));
  if (pages.length < 2) return notApplicable('Only one page was examined, so onward linking cannot be compared.');
  return pageCheck(
    ctx,
    (p) => (p.internalLinks > 0 ? { status: 'passed', note: `${plural(p.internalLinks, 'internal link')}` } : { status: 'warning', note: 'no internal links to other pages (dead end)' }),
    { ok: 'link onward to other pages', bad: 'have no internal links to other pages', naReason: 'No pages to assess.' },
  );
};

const soft404: CheckFn = (ctx) => {
  const p = ctx.site.soft404;
  if (!p.tested) return notTested('The not-found probe was not run.');
  if (p.error) return notTested(`The not-found probe could not complete (${p.error}).`);
  const url = p.probeUrl ?? '';
  const line = `GET ${ev(url, 140)} → ${p.status}${p.hops ? ` after ${plural(p.hops, 'redirect')} (final: ${ev(p.finalUrl ?? '', 100)})` : ''}`;
  if (p.status === 404 || p.status === 410) return { status: 'passed', explanation: `A non-existent URL correctly returns HTTP ${p.status}.`, evidence: [line], examined: 1 };
  if (p.status !== null && p.status >= 200 && p.status < 300) {
    return { status: 'failed', explanation: 'A deliberately non-existent URL returned a success status (HTTP 200) instead of 404 — a "soft 404".', evidence: [line], affected: [url], affectedCount: 1, examined: 1 };
  }
  if (p.status !== null && p.status >= 300 && p.status < 400) {
    return { status: 'failed', explanation: 'A non-existent URL answers with a redirect instead of a 404 status.', evidence: [line], affected: [url], affectedCount: 1, examined: 1 };
  }
  if (p.status === 401 || p.status === 403 || p.status === 429) return notTested(`The probe was refused (HTTP ${p.status}), likely by bot protection, so missing-page behaviour is unknown.`);
  return { status: 'warning', explanation: `A non-existent URL returned HTTP ${p.status} rather than 404.`, evidence: [line], affected: [url], affectedCount: 1, examined: 1 };
};

// ──────────────────────────── Indexability ────────────────────────────

function robotsTokens(p: { facts: { metaRobots: string[]; botMeta: Record<string, string[]> }; xRobots: string }): string[] {
  const x = parseXRobotsTag(p.xRobots);
  return [...p.facts.metaRobots, ...(p.facts.botMeta.googlebot ?? []), ...x.all, ...(x.byAgent.googlebot ?? [])];
}

const noindex: CheckFn = (ctx) => {
  const c = pageCheck(
    ctx,
    (p) => {
      const t = robotsTokens(p);
      if (t.includes('noindex') || t.includes('none')) {
        const where = [p.facts.metaRobots.includes('noindex') || p.facts.metaRobots.includes('none') ? 'robots meta tag' : '', /noindex|none/.test(p.xRobots) ? 'X-Robots-Tag header' : '', (p.facts.botMeta.googlebot ?? []).includes('noindex') ? 'googlebot meta tag' : ''].filter(Boolean).join(' + ');
        return { status: 'failed', note: `noindex set via ${where || 'robots directive'}` };
      }
      return { status: 'passed', note: 'indexable' };
    },
    { ok: 'are not blocked from indexing', bad: 'carry a noindex directive', naReason: 'No pages to assess.' },
  );
  // A noindex on a deeper page may be intentional (thank-you pages, search results); only the start page is critical.
  const startBad = c.affected?.some((u) => ctx.pages.find((p) => p.finalUrl === u && isStart(p)));
  if (c.status === 'failed' && !startBad) return { ...c, severity: 'low', explanation: `${c.explanation} If this is intentional (for example account or thank-you pages) no action is needed.` };
  return c;
};

const lenNote = (n: number, unit = 'characters'): string => `${n} ${unit}`;

const title: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const f = p.facts;
      if (f.titleCount === 0 || !f.title) return { status: 'failed', note: f.titleCount === 0 ? 'no <title> element' : 'empty <title>' };
      if (f.titleCount > 1) return { status: 'warning', note: `${f.titleCount} <title> elements; browsers use the first` };
      const n = f.title.length;
      if (n < 10) return { status: 'warning', note: `title is very short (${lenNote(n)}): "${ev(f.title, 80)}"` };
      if (n > 70) return { status: 'warning', note: `title is long (${lenNote(n)}) and will likely be truncated: "${ev(f.title, 80)}…"` };
      return { status: 'passed', note: `"${ev(f.title, 80)}" (${lenNote(n)})` };
    },
    { ok: 'have a descriptive title', bad: 'have a missing, empty, duplicated, very short or very long title', naReason: 'No pages to assess.' },
  );

const description: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const f = p.facts;
      if (f.descriptionCount === 0) return { status: 'failed', note: 'no meta description' };
      if (!f.description) return { status: 'failed', note: 'empty meta description' };
      if (f.descriptionCount > 1) return { status: 'warning', note: `${f.descriptionCount} meta descriptions; only one is used` };
      const n = f.description.length;
      if (n < 70) return { status: 'warning', note: `description is short (${lenNote(n)})` };
      if (n > 170) return { status: 'warning', note: `description is long (${lenNote(n)}) and may be truncated in results` };
      return { status: 'passed', note: lenNote(n) };
    },
    { ok: 'have a well-sized meta description', bad: 'have a missing, empty, duplicated, short or long meta description', naReason: 'No pages to assess.' },
  );

const canonical: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const f = p.facts;
      if (f.canonicalCount === 0) return { status: 'warning', note: 'no canonical link; search engines will pick a URL themselves' };
      if (f.canonicalCount > 1) return { status: 'failed', note: `${f.canonicalCount} canonical links declared; conflicting hints are ignored` };
      const c = f.canonical ?? '';
      if (!/^https?:\/\//i.test(c)) return { status: 'failed', note: `canonical is not an absolute http(s) URL: "${ev(c, 100)}"` };
      if (!isInternalUrl(p.finalUrl, c)) return { status: 'warning', note: `canonical points to another host: ${ev(c, 120)}` };
      if (p.finalUrl.startsWith('https:') && c.startsWith('http:')) return { status: 'warning', note: `canonical uses http:// on an https page: ${ev(c, 120)}` };
      return { status: 'passed', note: comparableUrl(c) === comparableUrl(p.finalUrl) ? 'self-referencing' : `points to ${ev(c, 120)}` };
    },
    { ok: 'declare a single, same-site canonical URL', bad: 'have a missing, duplicate, relative, cross-host or insecure canonical', naReason: 'No pages to assess.' },
  );

const canonicalTarget: CheckFn = (ctx) => {
  const pages = htmlPages(ctx);
  if (pages.length === 0) return notTested('No HTML pages were available.');
  const problems: string[] = [];
  const affected: string[] = [];
  let examined = 0;
  let untested = 0;
  for (const p of pages) {
    const c = p.facts.canonical;
    if (!c || p.facts.canonicalCount !== 1 || comparableUrl(c) === comparableUrl(p.finalUrl)) continue;
    const known = ctx.pages.find((q) => comparableUrl(q.finalUrl) === comparableUrl(c) || comparableUrl(q.url) === comparableUrl(c));
    const probe = ctx.site.canonicalProbes.find((q) => comparableUrl(q.url) === comparableUrl(c));
    if (known) {
      examined++;
      if (known.ok === false) {
        problems.push(`${pathOf(p.finalUrl)} → canonical ${ev(c, 100)} returns ${known.status || known.error?.code}`);
        affected.push(p.finalUrl);
      } else if (/noindex/.test(known.xRobots) || (known.facts?.metaRobots.includes('noindex') ?? false)) {
        problems.push(`${pathOf(p.finalUrl)} → canonical ${ev(c, 100)} is noindex`);
        affected.push(p.finalUrl);
      }
    } else if (probe && !probe.error) {
      examined++;
      if (probe.status >= 400 || probe.hops > 0 || probe.noindexHeader) {
        problems.push(`${pathOf(p.finalUrl)} → canonical ${ev(c, 100)} ${probe.status >= 400 ? `returns ${probe.status}` : probe.hops > 0 ? 'redirects' : 'is noindex'}`);
        affected.push(p.finalUrl);
      }
    } else {
      untested++;
    }
  }
  if (examined === 0 && untested === 0) return notApplicable('All canonical URLs are self-referencing, so there are no separate targets to verify.');
  if (examined === 0) return notTested(`${plural(untested, 'canonical target')} could not be requested within the scan limits.`);
  if (problems.length === 0) return { status: 'passed', explanation: `${plural(examined, 'canonical target')} resolved successfully.${untested ? ` ${plural(untested, 'other target')} were not requested.` : ''}`, evidence: [`Verified ${examined} canonical targets.`], examined };
  return { status: 'failed', explanation: `${plural(problems.length, 'canonical target')} is broken, redirected or noindex.`, evidence: problems.slice(0, 6), affected: affected.slice(0, 10), affectedCount: affected.length, examined, credit: Math.max(0, 1 - problems.length / examined) };
};

function duplicates(ctx: AuditContext, field: 'title' | 'description', label: string): Outcome {
  const pages = htmlPages(ctx);
  if (pages.length < 2) return notApplicable('Fewer than two pages were examined, so duplicates cannot be detected.');
  const groups = new Map<string, string[]>();
  for (const p of pages) {
    const v = field === 'title' ? p.facts.title : p.facts.description;
    if (!v) continue;
    const key = v.toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), p.finalUrl]);
  }
  const dup = [...groups.entries()].filter(([, urls]) => urls.length > 1);
  if (dup.length === 0) return { status: 'passed', explanation: `Every examined page has a unique ${label}.`, evidence: [`Compared ${plural(pages.length, 'page')}.`], examined: pages.length };
  const dupPages = dup.flatMap(([, urls]) => urls);
  return {
    status: 'warning',
    explanation: `${plural(dupPages.length, 'page')} share ${plural(dup.length, `duplicated ${label}`)}.`,
    evidence: dup.slice(0, 5).map(([text, urls]) => `"${ev(text, 80)}" used on ${urls.length} pages: ${urls.slice(0, 3).map((u) => ev(pathOf(u), 50)).join(', ')}${urls.length > 3 ? ', …' : ''}`),
    affected: dupPages.slice(0, 10),
    affectedCount: dupPages.length,
    examined: pages.length,
    credit: Math.max(0, 1 - dupPages.length / pages.length),
    severity: dupPages.length / pages.length >= 0.3 ? 'medium' : 'low',
  };
}

// ──────────────────────────── Technical quality ────────────────────────────

const https: CheckFn = (ctx) => {
  const s = startPage(ctx);
  if (!s) return notTested('The start page was not fetched.');
  if (s.error && !s.finalUrl.startsWith('http')) return notTested('The start URL could not be reached.');
  const url = s.error ? s.url : s.finalUrl;
  if (url.startsWith('https://')) return { status: 'passed', explanation: 'The site is served over HTTPS.', evidence: [`Final URL: ${ev(url, 140)}`], examined: 1 };
  if (s.error) return notTested('The start URL could not be reached, so the protocol of the final page is unknown.');
  return { status: 'failed', explanation: 'The page is served over plain HTTP, which is not encrypted.', evidence: [`Final URL: ${ev(url, 140)}`], affected: [url], affectedCount: 1, examined: 1 };
};

const httpRedirect: CheckFn = (ctx) => {
  const h = ctx.site.httpRedirect;
  const s = startPage(ctx);
  if (!h.tested) return notTested(h.skippedReason ?? 'The HTTP variant was not requested.');
  if (!s || (s.error && !s.error.code)) return notTested('The start page was not fetched.');
  if (h.error) {
    return { status: 'warning', explanation: 'Port 80 (http://) did not answer, so visitors typing http:// may not reach the site. Many hosts do not listen on port 80; add a redirect where possible.', evidence: [ev(`GET http variant → ${h.error}`)], affected: [], affectedCount: 1, examined: 1 };
  }
  if (h.finalUrl?.startsWith('https://')) return { status: 'passed', explanation: 'The http:// version redirects to https://.', evidence: [`http variant → ${h.status} → ${ev(h.finalUrl, 140)}`], examined: 1 };
  return { status: 'failed', explanation: 'The http:// version of the site does not redirect to https://.', evidence: [`http variant answered ${h.status} at ${ev(h.finalUrl ?? '', 140)}`], affected: h.finalUrl ? [h.finalUrl] : [], affectedCount: 1, examined: 1 };
};

const mixedContent: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      if (!p.finalUrl.startsWith('https://')) return { status: 'not_applicable' };
      const m = p.facts.mixedContent;
      return m.length ? { status: 'failed', note: `${plural(m.length, 'insecure resource')}: ${ev(m[0] ?? '', 100)}` } : { status: 'passed' };
    },
    { ok: 'load all resources over HTTPS', bad: 'load resources over insecure http://', naReason: 'The examined pages are not served over HTTPS, so mixed content does not apply.' },
  );

const hsts: CheckFn = (ctx) => {
  const s = startPage(ctx);
  if (!s || s.error) return notTested('The start page was not fetched.');
  if (!s.finalUrl.startsWith('https://')) return notApplicable('HSTS only applies to HTTPS sites.');
  const v = s.headers['strict-transport-security'];
  if (!v) return { status: 'failed', explanation: 'No Strict-Transport-Security header was sent.', evidence: ['Header absent on the start URL response.'], affected: [s.finalUrl], affectedCount: 1, examined: 1 };
  const m = /max-age=(\d+)/i.exec(v);
  const age = m ? Number(m[1]) : 0;
  if (age < 15552000) return { status: 'warning', explanation: `HSTS is set but max-age (${age}s) is shorter than the recommended 6 months.`, evidence: [`Strict-Transport-Security: ${ev(v, 120)}`], affected: [s.finalUrl], affectedCount: 1, examined: 1 };
  return { status: 'passed', explanation: 'HSTS is enabled with a long max-age.', evidence: [`Strict-Transport-Security: ${ev(v, 120)}`], examined: 1 };
};

const securityHeaders: CheckFn = (ctx) => {
  const s = startPage(ctx);
  if (!s || s.error) return notTested('The start page was not fetched.');
  const h = s.headers;
  const csp = h['content-security-policy'] ?? '';
  const items: Array<[string, boolean, string]> = [
    ['X-Content-Type-Options: nosniff', /nosniff/i.test(h['x-content-type-options'] ?? ''), 'X-Content-Type-Options'],
    ['Clickjacking protection (X-Frame-Options or CSP frame-ancestors)', Boolean(h['x-frame-options']) || /frame-ancestors/i.test(csp), 'X-Frame-Options / frame-ancestors'],
    ['Referrer-Policy', Boolean(h['referrer-policy']), 'Referrer-Policy'],
    ['Content-Security-Policy', csp !== '', 'Content-Security-Policy'],
  ];
  const present = items.filter((i) => i[1]);
  const missing = items.filter((i) => !i[1]);
  const evidence = [...present.map((i) => `✓ ${i[0]}`), ...missing.map((i) => `✗ missing ${i[2]}`)];
  if (missing.length === 0) return { status: 'passed', explanation: 'All four core security headers are present.', evidence, examined: 1 };
  return {
    status: present.length >= 2 ? 'warning' : 'failed',
    explanation: `${plural(missing.length, 'core security header')} missing on the start URL response.`,
    evidence,
    affected: [s.finalUrl],
    affectedCount: 1,
    examined: 1,
    credit: present.length / items.length,
  };
};

const responseTime: CheckFn = (ctx) => {
  const s = startPage(ctx);
  if (!s || s.error) return notTested('The start page was not fetched.');
  const ms = s.elapsedMs;
  const line = `Start page fetched in ${formatDuration(ms)} (${s.bytes} bytes) from the FRISQ edge.`;
  if (ms < 800) return { status: 'passed', explanation: `The server responded quickly (${formatDuration(ms)}).`, evidence: [line], examined: 1 };
  if (ms < 2000) return { status: 'warning', explanation: `The response took ${formatDuration(ms)}, which is slower than ideal.`, evidence: [line], affected: [s.finalUrl], affectedCount: 1, examined: 1 };
  return { status: 'failed', explanation: `The response took ${formatDuration(ms)}, which is slow.`, evidence: [line], affected: [s.finalUrl], affectedCount: 1, examined: 1 };
};

const pageWeight: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      if (p.truncated) return { status: 'failed', note: 'HTML exceeds 1 MB (analysis was truncated)' };
      if (p.bytes > 500_000) return { status: 'warning', note: `HTML is large (${Math.round(p.bytes / 1024)} KB)` };
      return { status: 'passed', note: `${Math.round(p.bytes / 1024)} KB` };
    },
    { ok: 'have reasonably sized HTML', bad: 'have very large HTML documents', naReason: 'No pages to assess.' },
  );

const infoDisclosure: CheckFn = (ctx) => {
  const s = startPage(ctx);
  if (!s || s.error) return notTested('The start page was not fetched.');
  const found: string[] = [];
  if (s.headers['server'] && /\d+\.\d+/.test(s.headers['server'])) found.push(`Server: ${s.headers['server']}`);
  if (s.headers['x-powered-by']) found.push(`X-Powered-By: ${s.headers['x-powered-by']}`);
  if (found.length === 0) return { status: 'passed', explanation: 'The response headers do not reveal software versions.', evidence: [s.headers['server'] ? `Server: ${s.headers['server']}` : 'No Server/X-Powered-By version details.'], examined: 1 };
  return { status: 'warning', explanation: 'Response headers reveal server software details that attackers can use.', evidence: found.map((f) => ev(f, 120)), affected: [s.finalUrl], affectedCount: 1, examined: 1 };
};

const charset: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => (p.facts.charset || /charset=/i.test(p.contentType) ? { status: 'passed', note: p.facts.charset ?? 'declared in Content-Type' } : { status: 'warning', note: 'no charset declared in meta tag or Content-Type' }),
    { ok: 'declare a character encoding', bad: 'do not declare a character encoding', naReason: 'No pages to assess.' },
  );

const technologies: CheckFn = (ctx) => {
  const techs = detectTechnologies(ctx.pages);
  if (ctx.pages.length === 0) return notTested('No pages were fetched.');
  return {
    status: 'passed',
    explanation: techs.length ? `Detected ${plural(techs.length, 'technology indicator')} from public signals.` : 'No well-known technology signatures were detected.',
    evidence: techs.length ? techs.slice(0, 12).map((t) => `${t.name} — ${ev(t.evidence, 120)}`) : ['No signatures matched. This does not mean no technology is used.'],
    examined: Math.min(ctx.pages.length, 5),
  };
};

export const CRAWL_CHECKS: Record<string, CheckFn> = {
  'crawl.reachable': reachable,
  'crawl.redirects': redirects,
  'crawl.robots-txt': robotsTxt,
  'crawl.robots-allows': robotsAllows,
  'crawl.sitemap': sitemap,
  'crawl.sitemap-health': sitemapHealth,
  'crawl.broken-links': brokenLinks,
  'crawl.redirected-links': redirectedLinks,
  'crawl.internal-linking': internalLinking,
  'crawl.soft-404': soft404,
  'idx.noindex': noindex,
  'idx.title': title,
  'idx.description': description,
  'idx.canonical': canonical,
  'idx.canonical-target': canonicalTarget,
  'idx.duplicate-titles': (ctx) => duplicates(ctx, 'title', 'title'),
  'idx.duplicate-descriptions': (ctx) => duplicates(ctx, 'description', 'meta description'),
  'tech.https': https,
  'tech.http-redirect': httpRedirect,
  'tech.mixed-content': mixedContent,
  'tech.hsts': hsts,
  'tech.security-headers': securityHeaders,
  'tech.response-time': responseTime,
  'tech.page-weight': pageWeight,
  'tech.info-disclosure': infoDisclosure,
  'tech.charset': charset,
  'tech.technologies': technologies,
};
