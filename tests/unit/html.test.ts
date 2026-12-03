import { describe, expect, it } from 'vitest';
import { extractPageFacts } from '../../worker/engine/html';

const BASE = 'https://example.com/blog/post';

const FULL = `<!DOCTYPE html>
<html lang="en-GB">
<head>
  <meta charset="utf-8">
  <title>  Acme &amp; Sons — Widgets  </title>
  <meta name="description" content="We make the best widgets in town.">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="index, FOLLOW">
  <meta name="googlebot" content="noindex">
  <meta name="generator" content="WordPress 6.4">
  <meta property="og:title" content="Acme">
  <meta property="og:image" content="/og.png">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="canonical" href="/blog/post?utm=1">
  <link rel="alternate" hreflang="fr" href="/fr/blog/post">
  <link rel="icon" href="/favicon.ico">
  <link rel="stylesheet" href="/a.css">
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Acme","url":"https://example.com","telephone":"+1-555-0100","sameAs":["https://twitter.com/acme"],"logo":"https://example.com/l.png"},{"@type":["WebSite","Thing"],"name":"Acme"}]}</script>
  <script type="application/ld+json">{ this is not json </script>
  <script src="/app.js" defer></script>
  <script>var inline = 1;</script>
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header><nav><a href="/">Home</a> <a href="/about" rel="nofollow">About</a></nav></header>
  <main id="main">
    <h1>Widgets</h1>
    <h2>Why us</h2>
    <h4>Skipped a level</h4>
    <p>Hello <b>world</b> this is visible text with several words in it.</p>
    <ul><li>one</li><li>two</li></ul>
    <img src="/a.png" alt="A widget">
    <img src="/b.png">
    <img src="/c.png" alt="">
    <a href="https://other.com/x">External site</a>
    <a href="mailto:hi@example.com">Mail</a>
    <a href="tel:+15550100">Call</a>
    <a href="/empty"></a>
    <a href="/img"><img src="/i.png" alt="Logo link"></a>
    <a href="javascript:void(0)">js</a>
    <form>
      <label for="e">Email</label><input id="e" type="email">
      <label>Name <input type="text"></label>
      <input type="text" id="u">
      <input type="hidden" name="t">
      <button type="submit"></button>
    </form>
    <img src="http://insecure.example.com/x.png" alt="mixed">
    <article itemscope itemtype="https://schema.org/Product"><span>x</span></article>
    <address>1 Road</address>
  </main>
  <footer><script>alert(1)</script><style>.x{}</style>Footer text</footer>
  <noscript>Please enable JavaScript</noscript>
</body>
</html>`;

describe('extractPageFacts — head metadata', () => {
  const f = extractPageFacts(FULL, BASE);
  it('reads lang, title (decoded + trimmed), description, viewport, charset', () => {
    expect(f.lang).toBe('en-GB');
    expect(f.title).toBe('Acme & Sons — Widgets');
    expect(f.titleCount).toBe(1);
    expect(f.description).toBe('We make the best widgets in town.');
    expect(f.viewport).toBe('width=device-width, initial-scale=1');
    expect(f.charset).toBe('utf-8');
  });
  it('resolves canonical against the page URL and counts it', () => {
    expect(f.canonical).toBe('https://example.com/blog/post?utm=1');
    expect(f.canonicalCount).toBe(1);
  });
  it('collects robots meta tokens and bot-specific meta', () => {
    expect(f.metaRobots).toEqual(['index', 'follow']);
    expect(f.botMeta.googlebot).toEqual(['noindex']);
  });
  it('reads hreflang, generator, open graph, twitter card, favicon, stylesheets', () => {
    expect(f.hreflangs).toEqual([{ lang: 'fr', href: 'https://example.com/fr/blog/post' }]);
    expect(f.generator).toBe('WordPress 6.4');
    expect(f.openGraph['og:title']).toBe('Acme');
    expect(f.openGraph['og:image']).toBe('/og.png');
    expect(f.twitterCard).toBe('summary_large_image');
    expect(f.hasFavicon).toBe(true);
    expect(f.stylesheets).toEqual(['https://example.com/a.css']);
  });
});

describe('extractPageFacts — body structure', () => {
  const f = extractPageFacts(FULL, BASE);
  it('captures headings with levels and text', () => {
    expect(f.headings.map((h) => [h.level, h.text])).toEqual([[1, 'Widgets'], [2, 'Why us'], [4, 'Skipped a level']]);
    expect(f.h1Count).toBe(1);
  });
  it('counts landmarks and semantic elements', () => {
    expect(f.landmarks).toMatchObject({ main: 1, nav: 1, header: 1, footer: 1, article: 1 });
    expect(f.semantic.lists).toBe(1);
    expect(f.semantic.paragraphs).toBe(1);
    expect(f.contact.addressTags).toBe(1);
  });
  it('measures visible text while ignoring script/style/noscript', () => {
    expect(f.text.chars).toBeGreaterThan(60);
    expect(f.text.sample).toContain('Hello world this is visible text');
    expect(f.text.sample).not.toContain('alert');
    expect(f.text.sample).not.toContain('var inline');
    expect(f.noscriptChars).toBeGreaterThan(10);
  });
  it('detects the skip link', () => expect(f.skipLink).toBe(true));
  it('counts scripts', () => {
    expect(f.scripts.total).toBe(5); // 2 ld+json + app.js + inline + footer inline
    expect(f.scripts.external).toEqual(['https://example.com/app.js']);
  });
});

describe('extractPageFacts — links and images', () => {
  const f = extractPageFacts(FULL, BASE);
  it('resolves http(s) links and classifies the rest', () => {
    const byText = Object.fromEntries(f.links.map((l) => [l.text || l.href, l]));
    expect(byText['Home']?.href).toBe('https://example.com/');
    expect(byText['About']?.rel).toBe('nofollow');
    expect(byText['External site']?.href).toBe('https://other.com/x');
    expect(f.links.some((l) => l.kind === 'mailto')).toBe(true);
    expect(f.links.some((l) => l.kind === 'tel')).toBe(true);
    expect(f.links.some((l) => l.kind === 'javascript')).toBe(true);
    expect(f.links.some((l) => l.kind === 'fragment')).toBe(true);
    expect(f.contact.mailto).toBe(1);
    expect(f.contact.tel).toBe(1);
  });
  it('flags links with no accessible name, but accepts image-alt names', () => {
    const empty = f.links.find((l) => l.href === 'https://example.com/empty');
    expect(empty?.hasName).toBe(false);
    const imgLink = f.links.find((l) => l.href === 'https://example.com/img');
    expect(imgLink?.hasName).toBe(true);
    expect(f.emptyLinks).toBe(1);
  });
  it('counts images missing alt vs intentionally empty alt', () => {
    expect(f.imageTotal).toBe(5);
    expect(f.imageMissingAlt).toBe(1);
    expect(f.imageEmptyAlt).toBe(1);
  });
  it('reports mixed content on https pages', () => {
    expect(f.mixedContent).toEqual(['http://insecure.example.com/x.png']);
  });
});

describe('extractPageFacts — forms', () => {
  const f = extractPageFacts(FULL, BASE);
  it('counts form controls and those without labels', () => {
    expect(f.formControls).toBe(3); // hidden + submit button excluded
    expect(f.unlabeledControls).toBe(1);
    expect(f.emptyButtons).toBe(1);
  });
});

describe('extractPageFacts — structured data', () => {
  const f = extractPageFacts(FULL, BASE);
  it('parses JSON-LD graphs, flattening types and entity fields', () => {
    const good = f.jsonLd.find((j) => j.valid);
    expect(good?.types.sort()).toEqual(['Organization', 'Thing', 'WebSite']);
    expect(good?.hasContext).toBe(true);
    const org = good?.entities.find((e) => e.type === 'Organization');
    expect(org).toMatchObject({ name: 'Acme', telephone: '+1-555-0100', hasLogo: true });
    expect(org?.sameAs).toEqual(['https://twitter.com/acme']);
  });
  it('records invalid JSON-LD blocks with an error instead of throwing', () => {
    const bad = f.jsonLd.find((j) => !j.valid);
    expect(bad?.error).toBeTruthy();
  });
  it('collects microdata item types', () => expect(f.microdataTypes).toEqual(['Product']));
});

describe('extractPageFacts — SPA shells and degenerate input', () => {
  it('flags an empty client-rendered root', () => {
    const f = extractPageFacts('<html><body><div id="root"></div><script src="/bundle.js"></script></body></html>', 'https://spa.example.com/');
    expect(f.spaShell.rootId).toBe('root');
    expect(f.spaShell.rootTextChars).toBe(0);
    expect(f.text.chars).toBe(0);
  });
  it('sees server-rendered text inside a framework root', () => {
    const f = extractPageFacts('<body><div id="__next"><h1>Hello</h1><p>Server rendered content here.</p></div></body>', 'https://ssr.example.com/');
    expect(f.spaShell.rootId).toBe('__next');
    expect(f.spaShell.rootTextChars).toBeGreaterThan(20);
  });
  it('counts duplicate titles, descriptions and canonicals', () => {
    const f = extractPageFacts('<head><title>A</title><title>B</title><meta name="description" content="x"><meta name="description" content="y"><link rel="canonical" href="/a"><link rel="canonical" href="/b"></head>', 'https://e.com/');
    expect(f.titleCount).toBe(2);
    expect(f.descriptionCount).toBe(2);
    expect(f.canonicalCount).toBe(2);
  });
  it('survives garbage and empty input', () => {
    expect(() => extractPageFacts('', 'https://e.com/')).not.toThrow();
    expect(() => extractPageFacts('<<<>>><div <p', 'https://e.com/')).not.toThrow();
    expect(extractPageFacts('', 'https://e.com/').title).toBeNull();
  });
  it('caps parsing at the byte limit and says so', () => {
    const html = '<html><head><title>T</title></head><body>' + '<p>x</p>'.repeat(200_000) + '</body></html>';
    const f = extractPageFacts(html, 'https://e.com/', 10_000);
    expect(f.htmlTruncated).toBe(true);
    expect(f.title).toBe('T');
  });
  it('never executes or returns markup: text values are plain strings', () => {
    const f = extractPageFacts('<title>&lt;script&gt;alert(1)&lt;/script&gt;</title><h1><img src=x onerror=alert(1)>Hi</h1>', 'https://e.com/');
    expect(f.title).toBe('<script>alert(1)</script>');
    expect(f.headings[0]?.text).toBe('Hi');
  });
  it('does not treat http mixed content as an issue on http pages', () => {
    const f = extractPageFacts('<img src="http://e.com/a.png" alt="x">', 'http://e.com/');
    expect(f.mixedContent).toEqual([]);
  });
});
