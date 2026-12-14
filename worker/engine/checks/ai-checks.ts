import { AI_BOTS } from '../../../shared/ai-bots.js';
import { comparableUrl, pathOf, plural } from '../../../shared/text.js';
import { parseXRobotsTag } from '../digest.js';
import { ev, htmlPages, notApplicable, notTested, pageCheck, type AuditContext, type Outcome } from './helpers.js';

type CheckFn = (ctx: AuditContext) => Outcome;

const AI_TOKENS = new Set(AI_BOTS.map((b) => b.token.toLowerCase()));
const ORG_TYPE = /^(Organization|Corporation|LocalBusiness|NGO|Person|OnlineStore|Store|Restaurant|ProfessionalService|MedicalOrganization|EducationalOrganization|[A-Za-z]*Business)$/;
const GENERIC_TYPES = new Set(['WebSite', 'WebPage', 'BreadcrumbList', 'ItemList', 'ListItem', 'SearchAction', 'Thing', 'ImageObject', 'ReadAction', 'EntryPoint', 'SiteNavigationElement', 'WPHeader', 'WPFooter']);
const GENERIC_HEADINGS = new Set(['welcome', 'home', 'homepage', 'untitled', 'hello', 'heading', 'title', 'more', 'page', 'click here', 'read more', 'learn more', 'details', 'content', 'main', 'section', 'new page', 'index']);

const robotsPolicyLine = (r: { token: string; vendor: string; access: string; source: string; rule?: string }): string =>
  `${r.token} (${r.vendor}): ${r.access}${r.rule ? ` by ${r.rule}` : ''} — ${r.source === 'explicit' ? 'explicit rule' : r.source === 'wildcard' ? 'inherits the * group' : 'no rule applies'}`;

const robotsSearchBots: CheckFn = (ctx) => {
  const r = ctx.site.robots;
  if (r.status === 'unreachable' || r.status === 'not_tested') return notTested('robots.txt could not be retrieved, so AI crawler policy is unknown.');
  const rows = r.aiBots.filter((b) => b.purpose === 'search' || b.purpose === 'user-action');
  if (rows.length === 0) return notTested('No AI crawler policy data is available.');
  const blocked = rows.filter((b) => b.access === 'blocked');
  const partial = rows.filter((b) => b.access === 'partial');
  const evidence = [...blocked, ...partial].slice(0, 7).map(robotsPolicyLine);
  if (blocked.length === rows.length) {
    return { status: 'failed', explanation: `robots.txt blocks all ${rows.length} AI search and assistant crawlers FRISQ knows about.`, evidence, affected: [r.url], affectedCount: blocked.length, examined: 1, credit: 0 };
  }
  if (blocked.length > 0) {
    return { status: 'warning', explanation: `robots.txt blocks ${plural(blocked.length, 'AI search/assistant crawler')}: ${blocked.map((b) => b.token).join(', ')}.`, evidence, affected: [r.url], affectedCount: blocked.length, examined: 1, credit: 1 - blocked.length / rows.length };
  }
  const note = r.status === 'found' ? `${rows.length} AI search/assistant crawlers are allowed at the site root.` : 'No robots.txt restrictions apply to AI search/assistant crawlers.';
  return { status: 'passed', explanation: note, evidence: partial.length ? [...evidence, 'Partial path restrictions apply to the crawlers listed above.'] : [`Checked ${rows.map((b) => b.token).join(', ')}`], examined: 1 };
};

const robotsTrainingBots: CheckFn = (ctx) => {
  const r = ctx.site.robots;
  if (r.status === 'unreachable' || r.status === 'not_tested') return notTested('robots.txt could not be retrieved.');
  const rows = r.aiBots.filter((b) => b.purpose === 'training' || b.purpose === 'other');
  const blocked = rows.filter((b) => b.access === 'blocked');
  return {
    status: 'passed',
    explanation: blocked.length ? `${plural(blocked.length, 'AI training crawler')} blocked by robots.txt (${blocked.map((b) => b.token).join(', ')}). This is a policy choice and is not scored.` : 'No AI training crawlers are blocked by robots.txt. This is a policy choice and is not scored.',
    evidence: blocked.length ? blocked.slice(0, 8).map(robotsPolicyLine) : [`Checked ${rows.map((b) => b.token).join(', ')}`],
    examined: 1,
  };
};

const metaDirectives: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const x = parseXRobotsTag(p.xRobots);
      const generic = [...p.facts.metaRobots, ...x.all];
      const aiSpecific: string[] = [];
      for (const [name, toks] of Object.entries({ ...p.facts.botMeta })) if (AI_TOKENS.has(name)) aiSpecific.push(...toks.map((t) => `${name}:${t}`));
      for (const [name, toks] of Object.entries(x.byAgent)) if (AI_TOKENS.has(name)) aiSpecific.push(...toks.map((t) => `${name}:${t}`));
      if (generic.includes('noindex') || generic.includes('none')) return { status: 'failed', note: 'noindex blocks search-grounded AI systems' };
      if (aiSpecific.some((t) => /:(noindex|none|noai|noimageai)$/.test(t))) return { status: 'failed', note: `AI crawler directive: ${aiSpecific.slice(0, 2).join(', ')}` };
      const limiting = generic.filter((t) => t === 'nosnippet' || t === 'noai' || t === 'noimageai' || /^max-snippet:0$/.test(t));
      if (limiting.length) return { status: 'warning', note: `restricts snippets/AI use: ${[...new Set(limiting)].join(', ')}` };
      return { status: 'passed', note: 'no restrictive directives' };
    },
    { ok: 'carry no indexing, snippet or AI-use restrictions', bad: 'carry restrictive robots directives', naReason: 'No pages to assess.' },
  );

const serverRendered: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const f = p.facts;
      const shell = f.spaShell.rootId !== null && f.spaShell.rootTextChars < 100;
      const w = f.text.words;
      if (shell || w < 30) return { status: 'failed', note: `only ${w} words in the HTML${shell ? `; empty #${f.spaShell.rootId} app shell` : ''} — content likely depends on JavaScript` };
      if (w < 100) return { status: 'warning', note: `${w} words in the HTML (little server-delivered text)` };
      return { status: 'passed', note: `${w} words present in the server HTML` };
    },
    { ok: 'deliver their main content in the HTML response', bad: 'deliver little or no content in the HTML response', naReason: 'No pages to assess.' },
  );

const jsDependence: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const f = p.facts;
      const reasons: string[] = [];
      if (f.spaShell.rootId && f.spaShell.rootTextChars < 100) reasons.push(`empty #${f.spaShell.rootId} container`);
      if (f.noscriptChars > 0 && f.text.words < 50) reasons.push('<noscript> fallback notice with almost no other text');
      if (f.scripts.total > 25) reasons.push(`${f.scripts.total} script tags`);
      if (f.scripts.total > 10 && f.text.words < 100) reasons.push('many scripts but little text');
      if (reasons.length >= 3) return { status: 'failed', note: reasons.join('; ') };
      if (reasons.length >= 1 && (reasons.length >= 2 || f.spaShell.rootId)) return { status: 'warning', note: reasons.join('; ') };
      return { status: 'passed', note: 'no strong JavaScript-dependence indicators' };
    },
    { ok: 'show no strong JavaScript-dependence indicators', bad: 'show signs of JavaScript-dependent content', naReason: 'No pages to assess.' },
  );

const semanticStructure: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const f = p.facts;
      const parts = [
        ['<main> landmark', f.landmarks.main > 0],
        ['single H1', f.h1Count === 1],
        ['section headings (≥3 headings)', f.headings.length >= 3],
        ['paragraphs/lists/tables', f.semantic.paragraphs >= 3 || f.semantic.lists + f.semantic.tables > 0],
      ] as const;
      const have = parts.filter((x) => x[1]);
      const missing = parts.filter((x) => !x[1]).map((x) => x[0]);
      if (have.length >= 4 || (have.length === 3 && f.landmarks.main > 0)) return { status: 'passed', note: have.map((x) => x[0]).join(', ') };
      if (have.length >= 2) return { status: 'warning', note: `missing ${missing.join(', ')}` };
      return { status: 'failed', note: `weak structure — missing ${missing.join(', ')}` };
    },
    { ok: 'have clear semantic structure', bad: 'have weak semantic structure', naReason: 'No pages to assess.' },
  );

const headingClarity: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const hs = p.facts.headings.filter((h) => h.text);
      if (hs.length === 0) return { status: 'not_applicable' };
      const generic = hs.filter((h) => GENERIC_HEADINGS.has(h.text.toLowerCase().replace(/[!.:]+$/, '').trim()));
      if (generic.length / hs.length > 0.4 || (hs.length === 1 && generic.length === 1)) {
        return { status: 'warning', note: `generic headings: ${generic.slice(0, 3).map((h) => `"${ev(h.text, 30)}"`).join(', ')}` };
      }
      return { status: 'passed', note: `${hs.length} descriptive headings` };
    },
    { ok: 'use descriptive headings', bad: 'rely on generic headings', naReason: 'The examined pages have no headings.' },
  );

const structuredData: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const types = p.facts.jsonLd.filter((b) => b.valid).flatMap((b) => b.types);
      const micro = p.facts.microdataTypes;
      const meaningful = [...types, ...micro].filter((t) => !GENERIC_TYPES.has(t));
      if (meaningful.length) return { status: 'passed', note: `types: ${[...new Set(meaningful)].slice(0, 4).join(', ')}` };
      if (types.length || micro.length) return { status: 'warning', note: `only generic types (${[...new Set([...types, ...micro])].slice(0, 3).join(', ')}) — no entity-specific type` };
      return { status: p.via === 'start' ? 'failed' : 'warning', note: 'no entity structured data' };
    },
    { ok: 'expose entity-specific structured data', bad: 'expose little or no entity structured data', naReason: 'No pages to assess.' },
  );

interface FlatEntity {
  type: string;
  name?: string;
  url?: string;
  telephone?: string;
  address?: string;
  sameAs: string[];
  hasLogo: boolean;
  page: string;
}

function entitiesOf(ctx: AuditContext): FlatEntity[] {
  return htmlPages(ctx).flatMap((p) => p.facts.jsonLd.filter((b) => b.valid).flatMap((b) => b.entities.map((e) => ({ ...e, page: p.finalUrl }))));
}

const entityClarity: CheckFn = (ctx) => {
  const pages = htmlPages(ctx);
  if (pages.length === 0) return notTested('No HTML pages were available.');
  const orgs = entitiesOf(ctx).filter((e) => ORG_TYPE.test(e.type) && e.name);
  if (orgs.length === 0) {
    return { status: 'failed', explanation: 'No Organization, LocalBusiness or Person entity with a name was found in structured data, so machines cannot tell who owns this site.', evidence: [`Examined ${plural(pages.length, 'page')}.`], affected: [pages[0]?.finalUrl ?? ''], affectedCount: 1, examined: pages.length };
  }
  const best = orgs.find((e) => e.url && (e.hasLogo || e.sameAs.length)) ?? orgs[0]!;
  const start = pages.find((p) => p.via === 'start') ?? pages[0]!;
  const hints = [start.facts.openGraph['og:site_name'], start.facts.title, start.facts.headings.find((h) => h.level === 1)?.text].filter((x): x is string => Boolean(x && x.length >= 3));
  const name = (best.name ?? '').toLowerCase();
  const consistent = hints.some((h) => h.toLowerCase().includes(name) || name.includes(h.toLowerCase()));
  const gaps = [!best.url ? 'url' : '', !(best.hasLogo || best.sameAs.length) ? 'logo or sameAs profiles' : '', !consistent ? 'name does not match the site title / og:site_name / H1' : ''].filter(Boolean);
  const evidence = [`${best.type}: "${ev(best.name ?? '', 60)}"${best.url ? ` (${ev(best.url, 80)})` : ''}`, `sameAs profiles: ${best.sameAs.length}`, `logo: ${best.hasLogo ? 'yes' : 'no'}`];
  if (gaps.length === 0) return { status: 'passed', explanation: 'A named organisation entity with a URL and identifying details is published and matches the site branding.', evidence, examined: pages.length };
  return { status: 'warning', explanation: `An organisation entity exists but is incomplete or inconsistent: missing/unclear ${gaps.join('; ')}.`, evidence, affected: [best.page], affectedCount: 1, examined: pages.length, credit: gaps.length >= 2 ? 0.25 : 0.6 };
};

const digits = (s: string): string => s.replace(/\D/g, '').slice(-9);

const businessConsistency: CheckFn = (ctx) => {
  const ents = entitiesOf(ctx);
  const phones = new Map<string, string>();
  const addresses = new Map<string, string>();
  for (const e of ents) {
    if (e.telephone && digits(e.telephone).length >= 6) phones.set(digits(e.telephone), e.telephone);
    if (e.address) addresses.set(e.address.toLowerCase().replace(/[^a-z0-9]/g, ''), e.address);
  }
  const visiblePhones = new Set(htmlPages(ctx).flatMap((p) => p.facts.contact.telHrefs.map((h) => digits(h))).filter((d) => d.length >= 6));
  if (phones.size === 0 && addresses.size === 0 && visiblePhones.size === 0) return notApplicable('No business phone number or address was found in structured data or tel: links.');
  const problems: string[] = [];
  let failed = false;
  if (phones.size > 1) {
    failed = true;
    problems.push(`Different phone numbers in structured data: ${[...phones.values()].slice(0, 3).map((p) => ev(p, 30)).join(' vs ')}`);
  }
  if (addresses.size > 1) problems.push(`Different addresses in structured data: ${[...addresses.values()].slice(0, 2).map((a) => `"${ev(a, 50)}"`).join(' vs ')}`);
  if (phones.size > 0 && visiblePhones.size > 0 && ![...visiblePhones].some((v) => phones.has(v))) problems.push('Visible tel: links do not match the phone number in structured data');
  if (problems.length === 0) return { status: 'passed', explanation: 'Business details are consistent wherever they appear.', evidence: [`Phone numbers: ${phones.size || visiblePhones.size}; addresses: ${addresses.size}`], examined: htmlPages(ctx).length };
  return { status: failed ? 'failed' : 'warning', explanation: 'Business details differ between pages or between structured data and visible contact links.', evidence: problems, affected: [...new Set(ents.map((e) => e.page))].slice(0, 10), affectedCount: new Set(ents.map((e) => e.page)).size, examined: htmlPages(ctx).length };
};

const canonicalConsistency: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const f = p.facts;
      if (!f.canonical) return { status: 'warning', note: 'no canonical URL to compare against' };
      if (comparableUrl(f.canonical) !== comparableUrl(p.finalUrl)) return { status: 'warning', note: `canonical ${ev(pathOf(f.canonical), 80)} differs from page URL ${ev(pathOf(p.finalUrl), 80)}` };
      const og = f.openGraph['og:url'];
      if (og && comparableUrl(og) !== comparableUrl(f.canonical)) return { status: 'warning', note: `og:url (${ev(pathOf(og), 80)}) disagrees with canonical` };
      return { status: 'passed', note: 'canonical, og:url and page URL agree' };
    },
    { ok: 'have consistent canonical, Open Graph and page URLs', bad: 'send conflicting URL signals', naReason: 'No pages to assess.' },
  );

const llmsTxt: CheckFn = (ctx) => {
  const l = ctx.site.llms;
  if (l.status === 'not_tested') return notTested('/llms.txt was not requested.');
  if (l.status === 'found') return { status: 'passed', explanation: '/llms.txt exists. This optional convention is not confirmed to be used by major AI products.', evidence: [`GET ${ev(l.url ?? '', 140)} → ${l.httpStatus} (${l.bytes} bytes)`], examined: 1 };
  return { status: 'warning', explanation: 'No /llms.txt file was found. This is optional and emerging, and its absence has minimal impact on the score.', evidence: [`GET ${ev(l.url ?? '/llms.txt', 140)} → ${l.httpStatus ?? 'not found'}`], affected: l.url ? [l.url] : [], affectedCount: 1, examined: 1, credit: 0.5 };
};

export const AI_CHECKS: Record<string, CheckFn> = {
  'ai.robots-search-bots': robotsSearchBots,
  'ai.robots-training-bots': robotsTrainingBots,
  'ai.meta-directives': metaDirectives,
  'ai.server-rendered': serverRendered,
  'ai.js-dependence': jsDependence,
  'ai.semantic-structure': semanticStructure,
  'ai.heading-clarity': headingClarity,
  'ai.structured-data': structuredData,
  'ai.entity-clarity': entityClarity,
  'ai.business-consistency': businessConsistency,
  'ai.canonical-consistency': canonicalConsistency,
  'ai.llms-txt': llmsTxt,
};
