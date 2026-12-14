import { decodeEntities } from './scan-html.js';

export interface SitemapUrl {
  loc: string;
  lastmod?: string;
}
export interface ParsedSitemap {
  kind: 'urlset' | 'index' | 'invalid';
  urls: SitemapUrl[];
  sitemaps: string[];
  /** Total <url> entries seen (may exceed urls.length when storage is capped). */
  urlCount: number;
  lastmodCount: number;
  invalidLastmod: number;
  invalidLocs: number;
  truncated: boolean;
}

const W3C_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;
/** Hard bound on entries examined, so a hostile 400 KB file of empty <url/> elements stays cheap. */
const MAX_ENTRIES = 40_000;

/** Text of the first <tag>…</tag> inside a block, unwrapped from CDATA and entity-decoded. */
function inner(block: string, tag: string): string | null {
  const open = block.indexOf(`<${tag}>`);
  if (open === -1) return null;
  const from = open + tag.length + 2;
  const close = block.indexOf(`</${tag}>`, from);
  if (close === -1) return null;
  let v = block.slice(from, close).trim();
  if (v.startsWith('<![CDATA[') && v.endsWith(']]>')) v = v.slice(9, -3).trim();
  return decodeEntities(v);
}

/**
 * Linear-time sitemap reader. Deliberately not a general XML parser: it looks for the `<urlset>` / `<sitemapindex>`
 * root and walks `<url>` / `<sitemap>` blocks with indexOf, so cost is proportional to the input and unclosed or
 * hostile markup just ends the scan.
 */
export function parseSitemap(xml: string, opts: { maxStore?: number } = {}): ParsedSitemap {
  const maxStore = opts.maxStore ?? 200;
  const out: ParsedSitemap = { kind: 'invalid', urls: [], sitemaps: [], urlCount: 0, lastmodCount: 0, invalidLastmod: 0, invalidLocs: 0, truncated: false };
  const urlset = xml.indexOf('<urlset');
  const index = xml.indexOf('<sitemapindex');
  if (urlset === -1 && index === -1) return out;
  out.kind = urlset !== -1 && (index === -1 || urlset < index) ? 'urlset' : 'index';
  const tag = out.kind === 'index' ? 'sitemap' : 'url';
  const open = `<${tag}`;
  const close = `</${tag}>`;

  let pos = 0;
  let entries = 0;
  for (;;) {
    const start = xml.indexOf(open, pos);
    if (start === -1) break;
    const after = xml.charCodeAt(start + open.length);
    if (after !== 62 && after !== 32 && after !== 10 && after !== 13 && after !== 9) {
      pos = start + open.length; // e.g. "<urlset" when looking for "<url"
      continue;
    }
    const end = xml.indexOf(close, start);
    if (end === -1) break;
    pos = end + close.length;
    if (++entries > MAX_ENTRIES) {
      out.truncated = true;
      break;
    }
    const block = xml.slice(start, end);
    const loc = inner(block, 'loc') ?? '';
    const isHttp = /^https?:\/\//i.test(loc);
    if (out.kind === 'index') {
      if (isHttp) {
        if (out.sitemaps.length < 50) out.sitemaps.push(loc);
      } else if (loc) out.invalidLocs++;
      continue;
    }
    if (!isHttp) {
      if (loc) out.invalidLocs++;
      continue;
    }
    out.urlCount++;
    const lastmod = inner(block, 'lastmod') ?? '';
    if (lastmod) {
      out.lastmodCount++;
      if (!W3C_DATE.test(lastmod)) out.invalidLastmod++;
    }
    if (out.urls.length < maxStore) out.urls.push(lastmod ? { loc, lastmod } : { loc });
    else out.truncated = true;
  }
  return out;
}
