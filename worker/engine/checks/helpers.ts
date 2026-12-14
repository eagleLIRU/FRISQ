import type { ScanMode } from '../../../shared/constants.js';
import { cleanText, comparableUrl, pathOf, plural } from '../../../shared/text.js';
import type { CheckStatus, Severity } from '../../../shared/types.js';
import type { DigestFacts, LinkCheck, PageDigest, SiteData } from '../types.js';

export interface Outcome {
  status: CheckStatus;
  explanation: string;
  evidence?: string[];
  affected?: string[];
  affectedCount?: number;
  examined?: number;
  /** Partial credit for scored statuses (e.g. mean over pages). Defaults from status. */
  credit?: number;
  severity?: Severity;
  /** Apply the one-level downgrade used when only a small share of pages is affected. */
  downgrade?: boolean;
  reason?: string;
}

export interface AuditContext {
  mode: ScanMode;
  scanId: string;
  startUrl: string;
  site: SiteData;
  /** Every page that was attempted (including failures and non-HTML). */
  pages: PageDigest[];
  linkChecks: LinkCheck[];
}

export type HtmlPage = PageDigest & { facts: DigestFacts };

/** Successfully fetched HTML pages, one per final URL (a link that redirects to an already-crawled page is not analysed twice). */
const HTML_PAGES_CACHE = new WeakMap<PageDigest[], HtmlPage[]>();
export const htmlPages = (ctx: AuditContext): HtmlPage[] => {
  // Memoised per page list: every check asks for this, and de-duplicating by URL costs a URL parse per page.
  const cached = HTML_PAGES_CACHE.get(ctx.pages);
  if (cached) return cached;
  const seen = new Set<string>();
  const out: HtmlPage[] = [];
  for (const p of ctx.pages) {
    if (!(p.ok && p.isHtml && p.facts !== null)) continue;
    const key = comparableUrl(p.finalUrl) + new URL(p.finalUrl).search;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p as HtmlPage);
  }
  HTML_PAGES_CACHE.set(ctx.pages, out);
  return out;
};
export const startPage = (ctx: AuditContext): PageDigest | undefined => ctx.pages.find((p) => p.via === 'start');
export const isStart = (p: PageDigest): boolean => p.via === 'start';

export const notTested = (reason: string): Outcome => ({ status: 'not_tested', explanation: reason, reason });
export const notApplicable = (reason: string): Outcome => ({ status: 'not_applicable', explanation: reason, reason });

/** Why page-level checks could not run on the start URL. */
export function startPageProblem(ctx: AuditContext): string {
  const s = startPage(ctx);
  if (!s) return 'The start page was not fetched.';
  if (s.error) return `The start page could not be fetched (${s.error.code}).`;
  if (s.ok === false) return `The start URL returned HTTP ${s.status}, so page content was not analysed.`;
  if (!s.isHtml) return `The start URL returned ${s.contentType || 'a non-HTML resource'}, not an HTML page.`;
  return 'No HTML page was available to analyse.';
}

export interface Verdict {
  status: 'passed' | 'warning' | 'failed' | 'not_applicable';
  note?: string;
}

export interface PageCheckOptions {
  /** Evaluate only the start page. */
  startOnly?: boolean;
  /** Sentence fragment for the all-good case: "All 3 examined pages {ok}". */
  ok: string;
  /** Sentence fragment for the failing case: "2 of 3 examined pages {bad}". */
  bad: string;
  naReason: string;
}

const verdictPass = (v: Verdict): boolean => v.status === 'passed';

/** Turns a plural verb phrase ("have a title", "are not blocked") into its singular form for single-page summaries. */
export function singular(phrase: string): string {
  const [first = '', ...rest] = phrase.split(' ');
  const verb = first === 'have' ? 'has' : first === 'are' ? 'is' : /[^aeiou]y$/.test(first) ? `${first.slice(0, -1)}ies` : `${first}s`;
  return [verb, ...rest].join(' ');
}

/** Evaluates a per-page rule over the examined pages and aggregates it into one check outcome. */
export function pageCheck(ctx: AuditContext, rule: (p: HtmlPage) => Verdict, opts: PageCheckOptions): Outcome {
  const all = htmlPages(ctx);
  const pages = opts.startOnly ? all.filter(isStart) : all;
  if (pages.length === 0) return notTested(startPageProblem(ctx));

  const rows = pages.map((p) => ({ p, v: rule(p) })).filter((r) => r.v.status !== 'not_applicable');
  if (rows.length === 0) return notApplicable(opts.naReason);

  const failed = rows.filter((r) => r.v.status === 'failed');
  const warned = rows.filter((r) => r.v.status === 'warning');
  const passed = rows.filter((r) => verdictPass(r.v));
  const n = rows.length;
  const bad = [...failed, ...warned];
  const credit = (passed.length + 0.5 * warned.length) / n;
  const status: CheckStatus = failed.length ? 'failed' : warned.length ? 'warning' : 'passed';
  const startAffected = bad.some((r) => isStart(r.p));
  const evidence = bad.slice(0, 6).map((r) => `${pathOf(r.p.finalUrl)} — ${r.v.note ?? opts.bad}`);
  if (bad.length > 6) evidence.push(`…and ${plural(bad.length - 6, 'more page')}`);
  const explanation =
    bad.length === 0
      ? n === 1 ? `The examined page ${singular(opts.ok)}.` : `All ${n} examined pages ${opts.ok}.`
      : n === 1 ? `The examined page ${singular(opts.bad)}.` : `${bad.length} of ${n} examined pages ${opts.bad}.`;
  return {
    status,
    explanation,
    evidence: bad.length ? evidence : rows.slice(0, 1).map((r) => `${pathOf(r.p.finalUrl)} — ${r.v.note ?? 'OK'}`),
    affected: bad.slice(0, 10).map((r) => r.p.finalUrl),
    affectedCount: bad.length,
    examined: n,
    credit,
    downgrade: failed.length > 0 && !startAffected && n >= 5 && failed.length / n < 0.2,
  };
}

/** Normalises evidence strings that came from the crawled site. */
export const ev = (s: string, max = 300): string => cleanText(s, max);
