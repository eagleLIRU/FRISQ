import { cleanText } from '../../shared/text.js';
import type { TechIndicator } from '../../shared/types.js';
import type { PageFacts } from './html.js';
import { isInternalUrl } from '../security/url.js';
import type { SafeFetchResult } from '../security/safe-fetch.js';
import { KEPT_HEADERS, type DigestFacts, type PageDigest } from './types.js';

const SKIP_EXT = /\.(?:pdf|jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|zip|gz|tgz|rar|7z|tar|mp3|mp4|webm|mov|avi|wav|ogg|css|js|mjs|json|xml|rss|atom|txt|csv|docx?|xlsx?|pptx?|woff2?|ttf|otf|eot|apk|dmg|exe|msi)$/i;

export function isCrawlablePath(url: string): boolean {
  try {
    return !SKIP_EXT.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

function pickHeaders(h: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of KEPT_HEADERS) {
    const v = h[k];
    if (v !== undefined) out[k] = cleanText(v, k === 'content-security-policy' ? 400 : 200);
  }
  return out;
}

/** Distinct internal http(s) link targets of a page, in document order. */
export function internalLinkTargets(facts: PageFacts, pageUrl: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of facts.links) {
    if (l.kind !== 'http') continue;
    if (!isInternalUrl(pageUrl, l.href)) continue;
    if (seen.has(l.href)) continue;
    seen.add(l.href);
    out.push(l.href);
  }
  return out;
}

export function toDigestFacts(facts: PageFacts): DigestFacts {
  const { links, images, stylesheets: _s, hreflangs: _h, ...rest } = facts;
  return {
    ...rest,
    headings: rest.headings.slice(0, 40),
    scripts: { ...rest.scripts, external: rest.scripts.external.slice(0, 15) },
    imageMissingSamples: images.filter((i) => i.alt === null).slice(0, 3).map((i) => cleanText(i.src, 160)),
    emptyLinkSamples: links.filter((l) => !l.hasName && l.href).slice(0, 3).map((l) => cleanText(l.href, 160)),
  };
}

export interface DigestInput {
  url: string;
  depth: number;
  via: PageDigest['via'];
  res: SafeFetchResult;
  facts: PageFacts | null;
}

export function makeDigest({ url, depth, via, res, facts }: DigestInput): PageDigest {
  const isHtml = /html|xhtml/i.test(res.contentType) || (res.contentType === '' && res.body.trimStart().startsWith('<'));
  const internal = facts ? facts.links.filter((l) => l.kind === 'http' && isInternalUrl(res.finalUrl, l.href)) : [];
  const external = facts ? facts.links.filter((l) => l.kind === 'http' && !isInternalUrl(res.finalUrl, l.href)) : [];
  return {
    url,
    finalUrl: res.finalUrl,
    depth,
    via,
    status: res.status,
    ok: res.status >= 200 && res.status < 300,
    isHtml,
    contentType: cleanText(res.contentType, 100),
    bytes: res.bytes,
    truncated: res.truncated,
    elapsedMs: res.elapsedMs,
    hops: res.hops.slice(0, 6),
    headers: pickHeaders(res.headers),
    xRobots: cleanText(res.headers['x-robots-tag'] ?? '', 200),
    facts: facts ? toDigestFacts(facts) : null,
    internalLinks: new Set(internal.map((l) => l.href)).size,
    externalLinks: new Set(external.map((l) => l.href)).size,
    nofollowLinks: facts ? facts.links.filter((l) => /nofollow/.test(l.rel)).length : 0,
  };
}

export function failedDigest(url: string, depth: number, via: PageDigest['via'], code: string, message: string, hops: PageDigest['hops'] = []): PageDigest {
  return {
    url, finalUrl: url, depth, via, status: 0, ok: false, isHtml: false, contentType: '', bytes: 0, truncated: false, elapsedMs: 0, hops: hops.slice(0, 6),
    headers: {}, xRobots: '', facts: null, internalLinks: 0, externalLinks: 0, nofollowLinks: 0, error: { code, message: cleanText(message, 200) },
  };
}

/** Parses an X-Robots-Tag header into generic directives and per-agent directives. */
export function parseXRobotsTag(value: string): { all: string[]; byAgent: Record<string, string[]> } {
  const all: string[] = [];
  const byAgent: Record<string, string[]> = {};
  // Multiple header values are joined with ", " by fetch; an agent prefix applies until the next prefix.
  let agent: string | null = null;
  for (const part of value.split(',')) {
    let p = part.trim().toLowerCase();
    if (!p) continue;
    const m = /^([a-z0-9_-]+)\s*:\s*(.*)$/.exec(p);
    if (m && !/^(unavailable_after|max-snippet|max-image-preview|max-video-preview)$/.test(m[1] ?? '')) {
      agent = m[1] ?? null;
      p = (m[2] ?? '').trim();
      if (!p) continue;
    }
    if (agent) (byAgent[agent] ??= []).push(p);
    else all.push(p);
  }
  return { all, byAgent };
}

interface TechRule {
  name: string;
  test: (ctx: TechContext) => string | null;
}
interface TechContext {
  headers: Record<string, string>;
  facts: DigestFacts | null;
  assets: string[];
}

const hasAsset = (ctx: TechContext, re: RegExp): string | null => {
  const hit = ctx.assets.find((a) => re.test(a));
  return hit ? `asset URL ${cleanText(hit, 100)}` : null;
};
const headerIs = (ctx: TechContext, name: string, re: RegExp): string | null => {
  const v = ctx.headers[name];
  return v && re.test(v) ? `${name}: ${cleanText(v, 80)}` : null;
};
const generatorIs = (ctx: TechContext, re: RegExp): string | null => {
  const g = ctx.facts?.generator;
  return g && re.test(g) ? `meta generator: ${cleanText(g, 80)}` : null;
};

const TECH_RULES: TechRule[] = [
  { name: 'WordPress', test: (c) => generatorIs(c, /wordpress/i) ?? hasAsset(c, /\/wp-(content|includes)\//i) ?? headerIs(c, 'x-pingback', /xmlrpc/i) },
  { name: 'Shopify', test: (c) => hasAsset(c, /cdn\.shopify\.com/i) ?? headerIs(c, 'x-shopify-stage', /./) },
  { name: 'Wix', test: (c) => hasAsset(c, /wixstatic\.com|parastorage\.com/i) ?? headerIs(c, 'x-wix-request-id', /./) },
  { name: 'Squarespace', test: (c) => hasAsset(c, /squarespace(-cdn)?\.com|sqspcdn\.com/i) ?? generatorIs(c, /squarespace/i) },
  { name: 'Webflow', test: (c) => generatorIs(c, /webflow/i) ?? hasAsset(c, /assets-global\.website-files\.com|webflow\.com/i) },
  { name: 'Drupal', test: (c) => generatorIs(c, /drupal/i) ?? headerIs(c, 'x-drupal-cache', /./) },
  { name: 'Joomla', test: (c) => generatorIs(c, /joomla/i) },
  { name: 'Ghost', test: (c) => generatorIs(c, /ghost/i) },
  { name: 'Hugo', test: (c) => generatorIs(c, /hugo/i) },
  { name: 'Jekyll', test: (c) => generatorIs(c, /jekyll/i) },
  { name: 'Astro', test: (c) => generatorIs(c, /astro/i) ?? hasAsset(c, /\/_astro\//i) },
  { name: 'Gatsby', test: (c) => generatorIs(c, /gatsby/i) ?? (c.facts?.spaShell.rootId === '___gatsby' ? 'root container #___gatsby' : null) },
  { name: 'Next.js', test: (c) => hasAsset(c, /\/_next\/static\//i) ?? (c.facts?.spaShell.rootId === '__next' ? 'root container #__next' : null) ?? headerIs(c, 'x-powered-by', /next\.js/i) },
  { name: 'Nuxt', test: (c) => hasAsset(c, /\/_nuxt\//i) ?? (c.facts?.spaShell.rootId === '__nuxt' ? 'root container #__nuxt' : null) },
  { name: 'Express', test: (c) => headerIs(c, 'x-powered-by', /express/i) },
  { name: 'PHP', test: (c) => headerIs(c, 'x-powered-by', /php/i) },
  { name: 'ASP.NET', test: (c) => headerIs(c, 'x-powered-by', /asp\.net/i) },
  { name: 'Cloudflare', test: (c) => headerIs(c, 'server', /cloudflare/i) ?? headerIs(c, 'cf-ray', /./) },
  { name: 'Vercel', test: (c) => headerIs(c, 'server', /vercel/i) ?? headerIs(c, 'x-vercel-id', /./) },
  { name: 'Netlify', test: (c) => headerIs(c, 'server', /netlify/i) ?? headerIs(c, 'x-nf-request-id', /./) },
  { name: 'GitHub Pages', test: (c) => headerIs(c, 'server', /github\.com/i) ?? headerIs(c, 'x-github-request-id', /./) },
  { name: 'nginx', test: (c) => headerIs(c, 'server', /nginx/i) },
  { name: 'Apache', test: (c) => headerIs(c, 'server', /apache/i) },
  { name: 'Google Analytics / Tag Manager', test: (c) => hasAsset(c, /googletagmanager\.com|google-analytics\.com/i) },
  { name: 'Cloudflare Web Analytics', test: (c) => hasAsset(c, /static\.cloudflareinsights\.com/i) },
  { name: 'jQuery', test: (c) => hasAsset(c, /jquery[.-][\d.]*(min\.)?js|\/jquery\.js/i) },
  { name: 'Bootstrap', test: (c) => hasAsset(c, /bootstrap[.@/-]/i) },
  { name: 'React (client root)', test: (c) => (c.facts?.spaShell.rootId === 'root' ? 'root container #root' : null) },
];

export function detectTechnologies(pages: readonly PageDigest[]): TechIndicator[] {
  const found = new Map<string, string>();
  for (const p of pages.slice(0, 5)) {
    const ctx: TechContext = { headers: p.headers, facts: p.facts, assets: p.facts?.scripts.external ?? [] };
    for (const rule of TECH_RULES) {
      if (found.has(rule.name)) continue;
      const ev = rule.test(ctx);
      if (ev) found.set(rule.name, ev);
    }
  }
  return [...found].map(([name, evidence]) => ({ name, evidence }));
}
