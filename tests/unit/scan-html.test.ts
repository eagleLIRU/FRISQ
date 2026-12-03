import { describe, expect, it } from 'vitest';
import { extractPageFacts } from '../../worker/engine/html';
import { parseSitemap } from '../../worker/engine/sitemap';
import { decodeEntities, scanHtml, type HtmlHandlers } from '../../worker/engine/scan-html';

interface Ev {
  t: 'open' | 'text' | 'close';
  v: string;
  a?: Record<string, string>;
}
function events(src: string): Ev[] {
  const out: Ev[] = [];
  const h: HtmlHandlers = {
    open: (name, a) => out.push({ t: 'open', v: name, a }),
    text: (d) => out.push({ t: 'text', v: d }),
    close: (name) => out.push({ t: 'close', v: name }),
  };
  scanHtml(src, h);
  return out;
}
const names = (evs: Ev[]) => evs.filter((e) => e.t !== 'text').map((e) => `${e.t === 'open' ? '<' : '</'}${e.v}>`);

describe('scanHtml tokenizer', () => {
  it('tokenizes tags, attributes (all quoting styles) and text', () => {
    const evs = events(`<A HREF="/x?a=1&amp;b=2" Class='k' data-x=plain disabled>Hi &amp; bye</A>`);
    expect(evs[0]).toMatchObject({ t: 'open', v: 'a', a: { href: '/x?a=1&b=2', class: 'k', 'data-x': 'plain', disabled: '' } });
    expect(evs[1]).toEqual({ t: 'text', v: 'Hi & bye' });
    expect(evs[2]).toEqual({ t: 'close', v: 'a' });
  });
  it('keeps ">" and "<" inside quoted attribute values', () => {
    const evs = events('<img alt="a > b < c" src=x><p>t</p>');
    expect(evs[0]!.a).toMatchObject({ alt: 'a > b < c', src: 'x' });
    expect(names(evs)).toEqual(['<img>', '</img>', '<p>', '</p>']);
  });
  it('treats script/style/title/textarea content as raw text, case-insensitively', () => {
    const evs = events('<script>if (a<b && c>d) { "</div>" }</SCRIPT><style>a>b{}</style><title>x &lt; y</title><p>after</p>');
    expect(evs.find((e) => e.t === 'text' && e.v.includes('a<b'))).toBeTruthy();
    expect(evs.some((e) => e.t === 'text' && e.v.includes('a>b{'))).toBe(false); // style text is not emitted
    expect(evs.find((e) => e.t === 'text' && e.v === 'x < y')).toBeTruthy(); // RCDATA is entity-decoded
    expect(names(evs)).toEqual(['<script>', '</script>', '<style>', '</style>', '<title>', '</title>', '<p>', '</p>']);
  });
  it('skips comments, doctype, CDATA and processing instructions', () => {
    expect(names(events('<!doctype html><!-- <b>no</b> --><?xml version="1"?><![CDATA[ <i> ]]><p>x</p>'))).toEqual(['<p>', '</p>']);
  });
  it('treats stray "<" as text and tolerates garbage without throwing', () => {
    const evs = events('a < b <<<>>> <3 <p');
    expect(evs.filter((e) => e.t === 'text').map((e) => e.v).join('')).toContain('a ');
    expect(() => events('<<<>>><div <p "x" =>< / >')).not.toThrow();
  });
  it('closes void elements immediately and honours self-closing syntax', () => {
    expect(names(events('<br><hr/><input type=text><span/>'))).toEqual(['<br>', '</br>', '<hr>', '</hr>', '<input>', '</input>', '<span>', '</span>']);
  });
  it('handles unterminated constructs by consuming the rest', () => {
    expect(() => events('<a href="never closed')).not.toThrow();
    expect(() => events('<!-- never closed')).not.toThrow();
    expect(() => events('<script>never closed')).not.toThrow();
    expect(events('<script>var a = 1;').some((e) => e.t === 'text' && e.v === 'var a = 1;')).toBe(true);
  });
  it('limits attribute counts and value sizes', () => {
    const many = `<div ${Array.from({ length: 200 }, (_, i) => `a${i}=1`).join(' ')} data="${'x'.repeat(10_000)}">`;
    const a = events(many)[0]!.a!;
    expect(Object.keys(a).length).toBeLessThanOrEqual(48);
    expect((a.data ?? '').length).toBeLessThanOrEqual(4000);
  });
  it('first duplicate attribute wins (like browsers)', () => {
    expect(events('<a href=one href=two>')[0]!.a!.href).toBe('one');
  });
  it('is linear on hostile input (no quadratic or catastrophic cases)', () => {
    const cases = ['<'.repeat(200_000), '<a '.repeat(60_000), '<a b="'.repeat(30_000), '<!--'.repeat(50_000), '<script>'.repeat(30_000), '</'.repeat(100_000), '<p>'.repeat(100_000), `<div ${'a=b '.repeat(50_000)}>`];
    for (const c of cases) {
      const t0 = performance.now();
      events(c);
      expect(performance.now() - t0, c.slice(0, 12)).toBeLessThan(1500);
    }
  });
  it('survives random byte soup', () => {
    let seed = 42;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
    const alphabet = ['<', '>', '/', '"', "'", '=', ' ', 'a', 'b', 'p', '!', '-', '&', ';', '#', 'x', '\n', '[', ']', '?'];
    for (let n = 0; n < 300; n++) {
      const s = Array.from({ length: 400 }, () => alphabet[Math.floor(rnd() * alphabet.length)]).join('');
      expect(() => extractPageFacts(s, 'https://e.com/')).not.toThrow();
    }
  });
});

describe('decodeEntities', () => {
  it('decodes common named and numeric references and leaves unknown ones alone', () => {
    expect(decodeEntities('a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39; &#x41;&#66; &copy;')).toBe('a & b <c> "d" \'e\' AB ©');
    expect(decodeEntities('&unknownthing; &amp')).toBe('&unknownthing; &amp');
    expect(decodeEntities('&#0; &#1114112; &#xD800;')).toBe('� � �');
  });
});

describe('extractPageFacts on awkward documents', () => {
  it('flags a truncated parse and still returns head metadata', () => {
    const doc = `<html><head><title>T</title></head><body>${'<p>x</p>'.repeat(50_000)}</body></html>`;
    const f = extractPageFacts(doc, 'https://e.com/', 20_000);
    expect(f.htmlTruncated).toBe(true);
    expect(f.title).toBe('T');
  });
  it('bounds JSON-LD parsing per page', () => {
    const block = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Thing","name":"${'n'.repeat(60_000)}"}</script>`;
    const f = extractPageFacts(`<head>${block.repeat(4)}</head>`, 'https://e.com/', 400_000);
    const parsed = f.jsonLd.filter((j) => j.valid).length;
    expect(parsed).toBeLessThanOrEqual(2);
    expect(f.jsonLd.some((j) => j.error?.includes('budget'))).toBe(true);
  });
});

describe('parseSitemap on hostile input', () => {
  it('does not match <url prefixes inside <urlset and handles unclosed entries', () => {
    const r = parseSitemap('<urlset><url><loc>https://e.com/a</loc></url><url><loc>https://e.com/b</loc>');
    expect(r.urls.map((u) => u.loc)).toEqual(['https://e.com/a']);
  });
  it('is linear on repeated open tags and bounds the entries examined', () => {
    for (const body of ['<urlset>' + '<url>'.repeat(100_000), '<urlset>' + '<url><loc>https://e.com/x</loc></url>'.repeat(30_000), '<sitemapindex>' + '<sitemap>'.repeat(100_000)]) {
      const t0 = performance.now();
      parseSitemap(body);
      expect(performance.now() - t0).toBeLessThan(1500);
    }
  });
  it('unwraps CDATA and decodes entities in <loc>', () => {
    const r = parseSitemap('<urlset><url><loc><![CDATA[https://e.com/a?x=1&y=2]]></loc></url><url><loc>https://e.com/b?x=1&amp;y=2</loc></url></urlset>');
    expect(r.urls.map((u) => u.loc)).toEqual(['https://e.com/a?x=1&y=2', 'https://e.com/b?x=1&y=2']);
  });
});
