import { pathOf, plural } from '../../../shared/text.js';
import { ev, htmlPages, isStart, notApplicable, pageCheck, type AuditContext, type Outcome } from './helpers.js';

type CheckFn = (ctx: AuditContext) => Outcome;

const ORG_TYPE = /^(Organization|Corporation|LocalBusiness|NGO|Person|OnlineStore|Store|Restaurant|ProfessionalService|MedicalOrganization|EducationalOrganization|[A-Za-z]*Business)$/;

// ──────────────────────────── Structured data ────────────────────────────

const sdPresent: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const f = p.facts;
      const kinds = [f.jsonLd.length ? `${f.jsonLd.length} JSON-LD` : '', f.microdataTypes.length ? `microdata (${f.microdataTypes.slice(0, 3).join(', ')})` : '', f.rdfaCount ? 'RDFa' : ''].filter(Boolean);
      if (kinds.length) return { status: 'passed', note: kinds.join(' + ') };
      return { status: isStart(p) ? 'failed' : 'warning', note: 'no JSON-LD, microdata or RDFa found' };
    },
    { ok: 'include structured data', bad: 'have no structured data', naReason: 'No pages to assess.' },
  );

const sdValid: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const blocks = p.facts.jsonLd;
      if (blocks.length === 0) return { status: 'not_applicable' };
      const bad = blocks.filter((b) => !b.valid);
      if (bad.length) return { status: 'failed', note: `${bad.length} of ${blocks.length} JSON-LD blocks invalid — ${ev(bad[0]?.error ?? '', 120)}` };
      return { status: 'passed', note: `${plural(blocks.length, 'valid block')}` };
    },
    { ok: 'have valid JSON-LD', bad: 'contain invalid JSON-LD', naReason: 'No JSON-LD blocks were found, so there is nothing to validate.' },
  );

const sdContextType: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const valid = p.facts.jsonLd.filter((b) => b.valid);
      if (valid.length === 0) return { status: 'not_applicable' };
      const noCtx = valid.filter((b) => !b.hasContext).length;
      const noType = valid.filter((b) => b.types.length === 0).length;
      if (noCtx || noType) return { status: 'warning', note: [noCtx ? `${noCtx} without a schema.org @context` : '', noType ? `${noType} without @type` : ''].filter(Boolean).join(', ') };
      return { status: 'passed', note: `types: ${valid.flatMap((b) => b.types).slice(0, 4).join(', ')}` };
    },
    { ok: 'declare schema.org @context and @type', bad: 'have JSON-LD missing @context or @type', naReason: 'No valid JSON-LD blocks to assess.' },
  );

const sdConsistency: CheckFn = (ctx) => {
  const pages = htmlPages(ctx);
  const withEntities = pages.filter((p) => p.facts.jsonLd.some((b) => b.valid && b.entities.some((e) => ORG_TYPE.test(e.type) || e.type === 'WebSite')));
  if (withEntities.length < 2) return notApplicable('Fewer than two examined pages carry Organization/WebSite structured data, so consistency cannot be compared.');
  const names = new Map<string, string[]>();
  const hosts = new Set<string>();
  for (const p of withEntities) {
    for (const b of p.facts.jsonLd) {
      for (const e of b.entities) {
        if (!(ORG_TYPE.test(e.type) || e.type === 'WebSite')) continue;
        if (e.name) names.set(e.name.toLowerCase(), [...(names.get(e.name.toLowerCase()) ?? []), pathOf(p.finalUrl)]);
        if (e.url) {
          try {
            hosts.add(new URL(e.url).hostname.replace(/^www\./, ''));
          } catch {
            /* ignore malformed entity URL */
          }
        }
      }
    }
  }
  const problems: string[] = [];
  if (names.size > 1) problems.push(`Entity names differ across pages: ${[...names.keys()].slice(0, 4).map((n) => `"${ev(n, 40)}"`).join(' vs ')}`);
  if (hosts.size > 1) problems.push(`Entity URLs point at different hosts: ${[...hosts].slice(0, 4).join(', ')}`);
  if (problems.length === 0) return { status: 'passed', explanation: `Organization/WebSite entities agree across ${withEntities.length} pages.`, evidence: [`Entity name: "${ev([...names.keys()][0] ?? '', 60)}"`], examined: withEntities.length };
  return { status: names.size > 1 ? 'failed' : 'warning', explanation: 'Structured data describes the organisation inconsistently across pages.', evidence: problems, affected: withEntities.slice(0, 10).map((p) => p.finalUrl), affectedCount: withEntities.length, examined: withEntities.length };
};

const openGraph: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const og = p.facts.openGraph;
      const missing = ['og:title', 'og:description', 'og:image'].filter((k) => !og[k]);
      return missing.length ? { status: 'warning', note: `missing ${missing.join(', ')}` } : { status: 'passed' };
    },
    { ok: 'have complete Open Graph tags', bad: 'are missing Open Graph tags', naReason: 'No pages to assess.' },
  );

// ──────────────────────────── Content organisation ────────────────────────────

const h1: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const f = p.facts;
      if (f.h1Count === 0) return { status: 'failed', note: 'no <h1>' };
      if (f.h1Count > 1) return { status: 'warning', note: `${f.h1Count} <h1> elements` };
      const h = f.headings.find((x) => x.level === 1);
      if (h && h.text === '') return { status: 'failed', note: 'the <h1> is empty' };
      return { status: 'passed', note: `"${ev(h?.text ?? '', 80)}"` };
    },
    { ok: 'have exactly one H1', bad: 'have a missing, empty or repeated H1', naReason: 'No pages to assess.' },
  );

const headingHierarchy: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const hs = p.facts.headings;
      if (hs.length === 0) return { status: 'not_applicable' };
      const problems: string[] = [];
      if ((hs[0]?.level ?? 1) > 2) problems.push(`starts at <h${hs[0]?.level}>`);
      for (let i = 1; i < hs.length; i++) {
        const prev = hs[i - 1]!.level;
        const cur = hs[i]!.level;
        if (cur > prev + 1) {
          problems.push(`h${prev} → h${cur} ("${ev(hs[i]!.text, 40)}")`);
          if (problems.length >= 3) break;
        }
      }
      return problems.length ? { status: 'warning', note: `skipped levels: ${problems.join('; ')}` } : { status: 'passed', note: `${hs.length} headings in order` };
    },
    { ok: 'use a logical heading order', bad: 'skip heading levels', naReason: 'The examined pages have no headings.' },
  );

const emptyHeadings: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const n = p.facts.headings.filter((h) => h.text === '').length;
      return n ? { status: 'warning', note: `${plural(n, 'empty heading')}` } : { status: 'passed' };
    },
    { ok: 'have no empty headings', bad: 'contain empty headings', naReason: 'No pages to assess.' },
  );

const thinContent: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const w = p.facts.text.words;
      const spa = p.facts.spaShell.rootId && p.facts.spaShell.rootTextChars < 100;
      if (w < 50) return { status: 'failed', note: `only ${w} words of visible text${spa ? ' (client-rendered app shell)' : ''}` };
      if (w < 150) return { status: 'warning', note: `${w} words of visible text` };
      return { status: 'passed', note: `${w} words` };
    },
    { ok: 'contain enough readable text', bad: 'contain very little readable text in the HTML', naReason: 'No pages to assess.' },
  );

const landmarks: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const l = p.facts.landmarks;
      const chrome = l.nav + l.header + l.footer;
      if (l.main > 0 && chrome > 0) return { status: 'passed', note: `main, ${l.nav ? 'nav, ' : ''}${l.header ? 'header, ' : ''}${l.footer ? 'footer' : ''}`.replace(/, $/, '') };
      if (l.main === 0) return { status: 'warning', note: 'no <main> landmark' };
      return { status: 'warning', note: 'no nav/header/footer landmarks' };
    },
    { ok: 'use semantic landmarks', bad: 'lack semantic landmarks', naReason: 'No pages to assess.' },
  );

// ──────────────────────────── Technical accessibility ────────────────────────────

const lang: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const l = p.facts.lang;
      if (!l) return { status: 'failed', note: 'no lang attribute on <html>' };
      if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/i.test(l)) return { status: 'warning', note: `"${ev(l, 20)}" is not a valid language tag` };
      return { status: 'passed', note: l };
    },
    { ok: 'declare a valid page language', bad: 'lack a valid lang attribute', naReason: 'No pages to assess.' },
  );

const viewport: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const v = p.facts.viewport;
      if (!v) return { status: 'failed', note: 'no viewport meta tag' };
      const noZoom = /user-scalable\s*=\s*(no|0)/i.test(v) || /maximum-scale\s*=\s*(1(\.0)?|0?\.\d+)\b/i.test(v);
      if (noZoom) return { status: 'failed', note: `zoom disabled: "${ev(v, 80)}"` };
      if (!/width\s*=\s*device-width/i.test(v)) return { status: 'warning', note: `no width=device-width: "${ev(v, 80)}"` };
      return { status: 'passed', note: ev(v, 80) };
    },
    { ok: 'have a mobile-friendly, zoomable viewport', bad: 'have a missing or restrictive viewport', naReason: 'No pages to assess.' },
  );

const imgAlt: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      const f = p.facts;
      if (f.imageTotal === 0) return { status: 'not_applicable' };
      if (f.imageMissingAlt > 0) {
        const sample = f.imageMissingSamples[0];
        return { status: 'failed', note: `${f.imageMissingAlt} of ${f.imageTotal} images missing alt${sample ? ` (e.g. ${ev(sample, 80)})` : ''}` };
      }
      return { status: 'passed', note: `${f.imageTotal} images, ${f.imageEmptyAlt} decorative` };
    },
    { ok: 'give every image an alt attribute', bad: 'have images without alt text', naReason: 'The examined pages contain no images.' },
  );

const linkNames: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      if (p.facts.linkTotal === 0) return { status: 'not_applicable' };
      return p.facts.emptyLinks > 0
        ? { status: 'failed', note: `${plural(p.facts.emptyLinks, 'link')} with no accessible name${p.facts.emptyLinkSamples[0] ? ` (e.g. ${ev(p.facts.emptyLinkSamples[0], 80)})` : ''}` }
        : { status: 'passed' };
    },
    { ok: 'give every link an accessible name', bad: 'contain links with no accessible name', naReason: 'The examined pages contain no links.' },
  );

const formLabels: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      if (p.facts.formControls === 0) return { status: 'not_applicable' };
      return p.facts.unlabeledControls > 0
        ? { status: 'failed', note: `${p.facts.unlabeledControls} of ${p.facts.formControls} form fields have no label` }
        : { status: 'passed', note: `${p.facts.formControls} fields labelled` };
    },
    { ok: 'label every form field', bad: 'have unlabelled form fields', naReason: 'The examined pages contain no form fields.' },
  );

const buttonNames: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => (p.facts.emptyButtons > 0 ? { status: 'failed', note: `${plural(p.facts.emptyButtons, 'button')} with no accessible name` } : { status: 'passed' }),
    { ok: 'give every button an accessible name', bad: 'contain buttons without an accessible name', naReason: 'No pages to assess.' },
  );

const skipLink: CheckFn = (ctx) =>
  pageCheck(
    ctx,
    (p) => {
      if (p.facts.landmarks.nav === 0 && p.facts.linkTotal < 8) return { status: 'not_applicable' };
      return p.facts.skipLink ? { status: 'passed', note: 'skip link present' } : { status: 'warning', note: 'no skip-to-content link detected' };
    },
    { ok: 'provide a skip link', bad: 'lack a skip-to-content link', naReason: 'The examined pages have little navigation, so a skip link is not needed.' },
  );

export const CONTENT_CHECKS: Record<string, CheckFn> = {
  'sd.present': sdPresent,
  'sd.valid-json': sdValid,
  'sd.context-type': sdContextType,
  'sd.consistency': sdConsistency,
  'sd.open-graph': openGraph,
  'content.h1': h1,
  'content.heading-hierarchy': headingHierarchy,
  'content.empty-headings': emptyHeadings,
  'content.thin-content': thinContent,
  'content.landmarks': landmarks,
  'a11y.lang': lang,
  'a11y.viewport': viewport,
  'a11y.img-alt': imgAlt,
  'a11y.link-names': linkNames,
  'a11y.form-labels': formLabels,
  'a11y.button-names': buttonNames,
  'a11y.skip-link': skipLink,
};
