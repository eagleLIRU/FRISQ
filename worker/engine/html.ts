import { HTTP_LIMITS } from '../../shared/constants.js';
import { resolveHttpUrl } from '../security/url.js';
import { scanHtml, type HtmlHandlers } from './scan-html.js';

/**
 * Single-pass SAX extraction of audit facts from untrusted HTML.
 * Nothing here builds a DOM, executes scripts or returns markup: every value is a bounded plain string/number.
 * That keeps CPU low (Workers Free: 10 ms) and makes the output safe to store and render as text.
 */

export type LinkKind = 'http' | 'fragment' | 'mailto' | 'tel' | 'javascript' | 'other';

export interface HeadingFact {
  level: number;
  text: string;
}
export interface LinkFact {
  href: string;
  kind: LinkKind;
  text: string;
  rel: string;
  hasName: boolean;
}
export interface ImageFact {
  src: string;
  alt: string | null;
  loading: string | null;
  hasDimensions: boolean;
}
export interface JsonLdEntity {
  type: string;
  name?: string;
  url?: string;
  telephone?: string;
  email?: string;
  address?: string;
  sameAs: string[];
  hasLogo: boolean;
}
export interface JsonLdFact {
  valid: boolean;
  error?: string;
  size: number;
  hasContext: boolean;
  types: string[];
  entities: JsonLdEntity[];
}

export interface PageFacts {
  htmlTruncated: boolean;
  lang: string | null;
  title: string | null;
  titleCount: number;
  description: string | null;
  descriptionCount: number;
  canonical: string | null;
  canonicalCount: number;
  metaRobots: string[];
  botMeta: Record<string, string[]>;
  viewport: string | null;
  charset: string | null;
  hreflangs: Array<{ lang: string; href: string }>;
  generator: string | null;
  openGraph: Record<string, string>;
  twitterCard: string | null;
  hasFavicon: boolean;
  stylesheets: string[];
  metaRefresh: string | null;
  baseHref: string | null;
  headings: HeadingFact[];
  h1Count: number;
  links: LinkFact[];
  linkTotal: number;
  emptyLinks: number;
  images: ImageFact[];
  imageTotal: number;
  imageMissingAlt: number;
  imageEmptyAlt: number;
  jsonLd: JsonLdFact[];
  microdataTypes: string[];
  rdfaCount: number;
  formControls: number;
  unlabeledControls: number;
  emptyButtons: number;
  landmarks: { main: number; nav: number; header: number; footer: number; article: number; section: number; aside: number };
  semantic: { paragraphs: number; lists: number; tables: number; times: number };
  contact: { tel: number; mailto: number; addressTags: number; telHrefs: string[] };
  scripts: { total: number; external: string[]; inlineChars: number };
  text: { chars: number; words: number; sample: string };
  spaShell: { rootId: string | null; rootTextChars: number };
  noscriptChars: number;
  iframes: number;
  mixedContent: string[];
  skipLink: boolean;
}

const CAPS = { headings: 100, headingChars: 140, links: 300, linkText: 90, images: 150, hreflang: 30, jsonLdBytes: 100_000, jsonLdTotalBytes: 120_000, jsonLdBlocks: 12, entities: 20, sample: 400, str: 300, mixed: 10, externalScripts: 40, stylesheets: 20, og: 30 } as const;
const ROOT_IDS = new Set(['root', 'app', '__next', '__nuxt', '___gatsby', 'svelte', 'q-app', 'ember-app']);
/** h1..h6 without a regex: this runs for every element. */
const isHeading = (name: string): boolean => name.length === 2 && name.charCodeAt(0) === 104 && name.charCodeAt(1) >= 49 && name.charCodeAt(1) <= 54;
const NON_LABEL_INPUTS = new Set(['hidden', 'submit', 'button', 'reset', 'image']);

const clip = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);
const clean = (s: string, n: number = CAPS.str): string => clip(s.replace(/\s+/g, ' ').trim(), n);
// Control characters are stripped from every stored string so evidence cannot smuggle terminal/escape sequences.
// eslint-disable-next-line no-control-regex
const stripControl = (s: string): string => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
const tokens = (s: string): string[] => s.toLowerCase().split(/[,\s]+/).filter(Boolean);

function str(v: unknown, n = 200): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? clean(v, n) : undefined;
}

function addressText(v: unknown): string | undefined {
  if (typeof v === 'string') return str(v);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const parts = ['streetAddress', 'addressLocality', 'addressRegion', 'postalCode', 'addressCountry']
      .map((k) => (typeof o[k] === 'string' ? (o[k] as string) : typeof (o[k] as Record<string, unknown> | undefined)?.name === 'string' ? ((o[k] as Record<string, unknown>).name as string) : ''))
      .filter(Boolean);
    return parts.length ? clean(parts.join(', '), 200) : undefined;
  }
  return undefined;
}

export function parseJsonLd(raw: string): JsonLdFact {
  const size = raw.length;
  if (size > CAPS.jsonLdBytes) {
    return { valid: false, error: `JSON-LD block is larger than ${CAPS.jsonLdBytes / 1000} KB and was not parsed.`, size, hasContext: false, types: [], entities: [] };
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return { valid: false, error: clean(`Invalid JSON: ${e instanceof Error ? e.message : 'parse error'}`, 160), size, hasContext: false, types: [], entities: [] };
  }
  const types = new Set<string>();
  const entities: JsonLdEntity[] = [];
  let hasContext = false;
  const walk = (node: unknown, depth: number): void => {
    if (depth > 5 || node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const n of node.slice(0, 50)) walk(n, depth + 1);
      return;
    }
    const o = node as Record<string, unknown>;
    const ctx = o['@context'];
    if (ctx !== undefined && JSON.stringify(ctx).toLowerCase().includes('schema.org')) hasContext = true;
    const t = o['@type'];
    const typeList = (Array.isArray(t) ? t : t === undefined ? [] : [t]).filter((x): x is string => typeof x === 'string').map((x) => clip(x, 60));
    for (const ty of typeList) types.add(ty);
    if (typeList.length && entities.length < CAPS.entities) {
      const sameAsRaw = o.sameAs;
      const sameAs = (Array.isArray(sameAsRaw) ? sameAsRaw : sameAsRaw ? [sameAsRaw] : []).filter((x): x is string => typeof x === 'string').slice(0, 10).map((x) => clip(x, 200));
      const entity: JsonLdEntity = { type: typeList[0] as string, sameAs, hasLogo: o.logo !== undefined };
      const name = str(o.name);
      const url = str(o.url);
      const telephone = str(o.telephone);
      const email = str(o.email);
      const address = addressText(o.address);
      if (name) entity.name = name;
      if (url) entity.url = url;
      if (telephone) entity.telephone = telephone;
      if (email) entity.email = email;
      if (address) entity.address = address;
      entities.push(entity);
    }
    for (const [k, v] of Object.entries(o)) {
      if (k === '@context') continue;
      if (v && typeof v === 'object') walk(v, depth + 1);
    }
  };
  walk(data, 0);
  return { valid: true, size, hasContext, types: [...types], entities };
}

/** Scheme sniffing without URL parsing. 'http' here means "needs resolving". */
function quickKind(h: string): LinkKind {
  if (h.startsWith('#')) return 'fragment';
  const head = h.slice(0, 11).toLowerCase();
  if (head.startsWith('mailto:')) return 'mailto';
  if (head.startsWith('tel:')) return 'tel';
  if (head.startsWith('javascript:')) return 'javascript';
  return 'http';
}

function classifyHref(href: string, base: string): { kind: LinkKind; href: string } {
  const h = href.trim();
  if (h.startsWith('#')) return { kind: 'fragment', href: clip(h, 100) };
  if (/^mailto:/i.test(h)) return { kind: 'mailto', href: clip(h, 120) };
  if (/^tel:/i.test(h)) return { kind: 'tel', href: clip(h, 60) };
  if (/^javascript:/i.test(h)) return { kind: 'javascript', href: 'javascript:' };
  const resolved = resolveHttpUrl(h, base);
  return resolved ? { kind: 'http', href: clip(resolved, 500) } : { kind: 'other', href: clip(h, 120) };
}

interface AnchorState {
  href: string;
  rel: string;
  text: string;
  attrName: boolean;
  imgName: boolean;
}

export function extractPageFacts(html: string, pageUrl: string, maxChars: number = HTTP_LIMITS.maxParseBytes): PageFacts {
  const htmlTruncated = html.length > maxChars;
  const input = htmlTruncated ? html.slice(0, maxChars) : html;
  const pageIsHttps = pageUrl.startsWith('https:');

  const f: PageFacts = {
    htmlTruncated, lang: null, title: null, titleCount: 0, description: null, descriptionCount: 0, canonical: null, canonicalCount: 0,
    metaRobots: [], botMeta: {}, viewport: null, charset: null, hreflangs: [], generator: null, openGraph: {}, twitterCard: null,
    hasFavicon: false, stylesheets: [], metaRefresh: null, baseHref: null, headings: [], h1Count: 0, links: [], linkTotal: 0, emptyLinks: 0,
    images: [], imageTotal: 0, imageMissingAlt: 0, imageEmptyAlt: 0, jsonLd: [], microdataTypes: [], rdfaCount: 0, formControls: 0,
    unlabeledControls: 0, emptyButtons: 0,
    landmarks: { main: 0, nav: 0, header: 0, footer: 0, article: 0, section: 0, aside: 0 },
    semantic: { paragraphs: 0, lists: 0, tables: 0, times: 0 },
    contact: { tel: 0, mailto: 0, addressTags: 0, telHrefs: [] },
    scripts: { total: 0, external: [], inlineChars: 0 },
    text: { chars: 0, words: 0, sample: '' },
    spaShell: { rootId: null, rootTextChars: 0 },
    noscriptChars: 0, iframes: 0, mixedContent: [], skipLink: false,
  };

  const stack: string[] = [];
  let inHead = false;
  let svgDepth = 0;
  let noscriptDepth = 0;
  let labelDepth = 0;
  let styleDepth = 0;
  let titleBuf: string | null = null;
  let headingLevel = 0;
  let headingBuf = '';
  let anchor: AnchorState | null = null;
  let button: { text: string; attrName: boolean } | null = null;
  let ldBuf: string | null = null;
  let inlineScript = false;
  let rootDepth = 0;
  let sawFirstAnchor = false;
  const labelFor = new Set<string>();
  const controls: Array<{ id: string; named: boolean }> = [];
  let sample = '';
  let ldBudget = CAPS.jsonLdTotalBytes;

  const baseForLinks = (): string => f.baseHref ?? pageUrl;
  const mixed = (url: string | undefined): void => {
    if (pageIsHttps && url && /^http:\/\//i.test(url.trim()) && f.mixedContent.length < CAPS.mixed) f.mixedContent.push(clip(url.trim(), 300));
  };

  const handlers: HtmlHandlers = {
    open(name, a) {
        stack.push(name);
        const inSvg = svgDepth > 0;
        switch (name) {
          case 'html':
            if (a.lang) f.lang = clean(a.lang, 20);
            break;
          case 'head':
            inHead = true;
            break;
          case 'body':
            inHead = false;
            break;
          case 'svg':
            svgDepth++;
            break;
          case 'base':
            if (a.href && !f.baseHref) f.baseHref = resolveHttpUrl(a.href, pageUrl);
            break;
          case 'title':
            if (!inSvg) {
              f.titleCount++;
              if (f.titleCount === 1) titleBuf = '';
            }
            break;
          case 'meta': {
            const nm = (a.name ?? '').toLowerCase();
            const prop = (a.property ?? '').toLowerCase();
            const content = a.content ?? '';
            if (a.charset) f.charset = clean(a.charset, 30);
            if (a['http-equiv']?.toLowerCase() === 'refresh') f.metaRefresh = clean(content, 200);
            if (nm === 'description') {
              f.descriptionCount++;
              if (f.descriptionCount === 1) f.description = clean(content, 600);
            } else if (nm === 'viewport') f.viewport = clean(content, 200);
            else if (nm === 'generator') f.generator = clean(content, 100);
            else if (nm === 'robots') f.metaRobots.push(...tokens(content));
            else if (nm === 'twitter:card') f.twitterCard = clean(content, 60);
            else if (/bot$/.test(nm) && nm !== 'robots') f.botMeta[nm] = [...(f.botMeta[nm] ?? []), ...tokens(content)];
            if (prop.startsWith('og:') && Object.keys(f.openGraph).length < CAPS.og) f.openGraph[prop] = clean(content, 300);
            break;
          }
          case 'link': {
            const rel = (a.rel ?? '').toLowerCase().split(/\s+/);
            const href = a.href ?? '';
            if (rel.includes('canonical')) {
              f.canonicalCount++;
              if (f.canonicalCount === 1) f.canonical = resolveHttpUrl(href, baseForLinks()) ?? clean(href, 300);
            }
            if (rel.includes('alternate') && a.hreflang && f.hreflangs.length < CAPS.hreflang) {
              f.hreflangs.push({ lang: clean(a.hreflang, 20), href: resolveHttpUrl(href, baseForLinks()) ?? clean(href, 300) });
            }
            if (rel.includes('icon')) f.hasFavicon = true;
            if (rel.includes('stylesheet') && f.stylesheets.length < CAPS.stylesheets) {
              const abs = resolveHttpUrl(href, baseForLinks());
              if (abs) f.stylesheets.push(clip(abs, 300));
              mixed(abs ?? href);
            }
            break;
          }
          case 'script': {
            f.scripts.total++;
            const type = (a.type ?? '').toLowerCase();
            if (type.includes('ld+json')) {
              ldBuf = '';
            } else if (a.src) {
              const abs = resolveHttpUrl(a.src, baseForLinks());
              if (abs && f.scripts.external.length < CAPS.externalScripts) f.scripts.external.push(clip(abs, 300));
              mixed(abs ?? a.src);
            } else {
              inlineScript = true;
            }
            break;
          }
          case 'style':
            styleDepth++;
            break;
          case 'noscript':
            noscriptDepth++;
            break;
          case 'main': case 'nav': case 'header': case 'footer': case 'article': case 'section': case 'aside':
            f.landmarks[name]++;
            break;
          case 'p':
            f.semantic.paragraphs++;
            break;
          case 'ul': case 'ol':
            f.semantic.lists++;
            break;
          case 'table':
            f.semantic.tables++;
            break;
          case 'time':
            f.semantic.times++;
            break;
          case 'address':
            f.contact.addressTags++;
            break;
          case 'iframe':
            f.iframes++;
            mixed(a.src);
            break;
          case 'a': {
            const attrName = Boolean((a['aria-label'] ?? '').trim() || (a.title ?? '').trim() || (a['aria-labelledby'] ?? '').trim());
            anchor = { href: a.href ?? '', rel: (a.rel ?? '').toLowerCase().trim(), text: '', attrName, imgName: false };
            break;
          }
          case 'img': {
            f.imageTotal++;
            const alt = a.alt === undefined ? null : a.alt;
            if (alt === null) f.imageMissingAlt++;
            else if (alt.trim() === '') f.imageEmptyAlt++;
            if (f.images.length < CAPS.images) {
              f.images.push({ src: clip(a.src ?? '', 300), alt: alt === null ? null : clean(alt, 120), loading: a.loading ?? null, hasDimensions: Boolean(a.width && a.height) });
            }
            if (anchor && alt && alt.trim() !== '') anchor.imgName = true;
            mixed(a.src);
            break;
          }
          case 'button':
            button = { text: '', attrName: Boolean((a['aria-label'] ?? '').trim() || (a.title ?? '').trim() || (a['aria-labelledby'] ?? '').trim()) };
            break;
          case 'label':
            labelDepth++;
            if (a.for) labelFor.add(a.for);
            break;
          case 'input': case 'select': case 'textarea': {
            const type = (a.type ?? 'text').toLowerCase();
            if (name === 'input' && NON_LABEL_INPUTS.has(type)) {
              // <input type=submit> has a browser default label; button/reset without a value or aria-label do not.
              if ((type === 'button' || type === 'reset') && !(a.value ?? '').trim() && !(a['aria-label'] ?? '').trim()) f.emptyButtons++;
              if (type === 'image' && !(a.alt ?? '').trim()) f.emptyButtons++;
              break;
            }
            f.formControls++;
            controls.push({ id: a.id ?? '', named: labelDepth > 0 || Boolean((a['aria-label'] ?? '').trim() || (a['aria-labelledby'] ?? '').trim() || (a.title ?? '').trim()) });
            break;
          }
          default:
            break;
        }
        if (isHeading(name)) {
          headingLevel = Number(name.slice(1));
          headingBuf = '';
        }
        if (name === 'video' || name === 'audio' || name === 'source' || name === 'embed') mixed(a.src);
        if (a.itemscope !== undefined && a.itemtype && f.microdataTypes.length < 20) {
          const t = a.itemtype.split('/').filter(Boolean).pop();
          if (t) f.microdataTypes.push(clip(t, 60));
        }
        if (a.typeof !== undefined || a.vocab !== undefined) f.rdfaCount++;
        if (rootDepth === 0 && a.id && ROOT_IDS.has(a.id) && f.spaShell.rootId === null) {
          f.spaShell.rootId = a.id;
          rootDepth = stack.length;
        }
      },

    text(data) {
        if (ldBuf !== null) {
          if (ldBuf.length <= CAPS.jsonLdBytes + 1) ldBuf += data;
          return;
        }
        if (inlineScript) {
          f.scripts.inlineChars += data.length;
          return;
        }
        if (styleDepth > 0) return;
        if (titleBuf !== null) {
          titleBuf += data;
          return;
        }
        if (inHead || svgDepth > 0) return;
        if (noscriptDepth > 0) {
          f.noscriptChars += data.trim().length;
          return;
        }
        // One pass over the characters: collapsed length and word count without allocating regex match arrays.
        let words = 0;
        let chars = 0;
        let inWord = false;
        let lastSpace = true;
        for (let k = 0; k < data.length; k++) {
          const c = data.charCodeAt(k);
          if (c === 32 || (c >= 9 && c <= 13) || c === 160) {
            inWord = false;
            if (!lastSpace) {
              chars++;
              lastSpace = true;
            }
          } else {
            chars++;
            lastSpace = false;
            if (!inWord) {
              words++;
              inWord = true;
            }
          }
        }
        if (chars === 0) return;
        f.text.chars += chars;
        f.text.words += words;
        if (sample.length < CAPS.sample) sample += data.replace(/\s+/g, ' ');
        if (rootDepth > 0 && words > 0) f.spaShell.rootTextChars += chars;
        if (headingLevel > 0) headingBuf += data;
        if (anchor) anchor.text += data;
        if (button) button.text += data;
      },

    close(name) {
        const idx = stack.lastIndexOf(name);
        if (idx !== -1) stack.length = idx;
        if (rootDepth > 0 && stack.length < rootDepth) rootDepth = -1;
        switch (name) {
          case 'head':
            inHead = false;
            break;
          case 'svg':
            if (svgDepth > 0) svgDepth--;
            break;
          case 'title':
            if (titleBuf !== null) {
              f.title = clean(stripControl(titleBuf), 300);
              titleBuf = null;
            }
            break;
          case 'style':
            if (styleDepth > 0) styleDepth--;
            break;
          case 'noscript':
            if (noscriptDepth > 0) noscriptDepth--;
            break;
          case 'label':
            if (labelDepth > 0) labelDepth--;
            break;
          case 'script':
            inlineScript = false;
            if (ldBuf !== null) {
              if (f.jsonLd.length < CAPS.jsonLdBlocks) {
                if (ldBudget >= ldBuf.length) {
                  ldBudget -= ldBuf.length;
                  f.jsonLd.push(parseJsonLd(ldBuf));
                } else {
                  f.jsonLd.push({ valid: false, error: 'Not parsed: the per-page structured-data size budget was used up.', size: ldBuf.length, hasContext: false, types: [], entities: [] });
                }
              }
              ldBuf = null;
            }
            break;
          case 'button':
            if (button) {
              if (!button.text.trim() && !button.attrName) f.emptyButtons++;
              button = null;
            }
            break;
          case 'a':
            if (anchor) {
              f.linkTotal++;
              const text = clean(stripControl(anchor.text), CAPS.linkText);
              const hasName = text !== '' || anchor.attrName || anchor.imgName;
              const rawHref = anchor.href.trim();
              const quick = quickKind(rawHref);
              if (!hasName && rawHref !== '') f.emptyLinks++;
              if (quick === 'mailto') f.contact.mailto++;
              if (quick === 'tel') {
                f.contact.tel++;
                if (f.contact.telHrefs.length < 3) f.contact.telHrefs.push(clip(rawHref, 60));
              }
              if (!sawFirstAnchor) {
                sawFirstAnchor = true;
                if (quick === 'fragment' && /skip|jump to|main content/i.test(text)) f.skipLink = true;
              }
              // URL resolution (new URL) is the expensive part, so only links that are actually stored pay for it.
              if (f.links.length < CAPS.links && rawHref !== '') {
                const c = classifyHref(rawHref, baseForLinks());
                f.links.push({ href: c.href, kind: c.kind, text, rel: anchor.rel, hasName });
              }
              anchor = null;
            }
            break;
          default:
            if (isHeading(name) && headingLevel > 0) {
              const text = clean(stripControl(headingBuf), CAPS.headingChars);
              if (headingLevel === 1) f.h1Count++;
              if (f.headings.length < CAPS.headings) f.headings.push({ level: headingLevel, text });
              headingLevel = 0;
              headingBuf = '';
            }
        }
      },
  };

  try {
    scanHtml(input, handlers);
  } catch {
    // Malformed input must never abort an audit; whatever was collected so far is still evidence.
  }

  f.unlabeledControls = controls.filter((c) => !c.named && !(c.id && labelFor.has(c.id))).length;
  f.text.sample = clean(stripControl(sample), CAPS.sample);
  return f;
}
