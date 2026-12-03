import { describe, expect, it } from 'vitest';
import { parseSitemap } from '../../worker/engine/sitemap';

describe('parseSitemap', () => {
  it('parses a urlset with lastmod', () => {
    const r = parseSitemap(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://e.com/</loc><lastmod>2026-01-02</lastmod></url>
      <url><loc> https://e.com/a </loc></url></urlset>`);
    expect(r.kind).toBe('urlset');
    expect(r.urls.map((u) => u.loc)).toEqual(['https://e.com/', 'https://e.com/a']);
    expect(r.urls[0]?.lastmod).toBe('2026-01-02');
    expect(r.urlCount).toBe(2);
    expect(r.lastmodCount).toBe(1);
  });
  it('parses a sitemap index', () => {
    const r = parseSitemap('<sitemapindex><sitemap><loc>https://e.com/s1.xml</loc></sitemap><sitemap><loc>https://e.com/s2.xml</loc></sitemap></sitemapindex>');
    expect(r.kind).toBe('index');
    expect(r.sitemaps).toEqual(['https://e.com/s1.xml', 'https://e.com/s2.xml']);
  });
  it('ignores namespaced extension elements and decodes entities', () => {
    const r = parseSitemap('<urlset><url><loc>https://e.com/a?x=1&amp;y=2</loc><image:image><image:loc>https://e.com/i.png</image:loc></image:image></url></urlset>');
    expect(r.urls.map((u) => u.loc)).toEqual(['https://e.com/a?x=1&y=2']);
  });
  it('reports invalid lastmod values', () => {
    const r = parseSitemap('<urlset><url><loc>https://e.com/</loc><lastmod>yesterday</lastmod></url></urlset>');
    expect(r.invalidLastmod).toBe(1);
  });
  it('flags non-sitemap content (e.g. an HTML 200 page) as invalid', () => {
    const r = parseSitemap('<!doctype html><html><body>Not found</body></html>');
    expect(r.kind).toBe('invalid');
    expect(r.urls).toHaveLength(0);
  });
  it('flags empty input', () => expect(parseSitemap('').kind).toBe('invalid'));
  it('bounds stored URLs but still counts them', () => {
    const body = '<urlset>' + Array.from({ length: 800 }, (_, i) => `<url><loc>https://e.com/${i}</loc></url>`).join('') + '</urlset>';
    const r = parseSitemap(body, { maxStore: 100 });
    expect(r.urls).toHaveLength(100);
    expect(r.urlCount).toBe(800);
    expect(r.truncated).toBe(true);
  });
  it('rejects non-http(s) locs', () => {
    const r = parseSitemap('<urlset><url><loc>javascript:alert(1)</loc></url><url><loc>https://e.com/ok</loc></url></urlset>');
    expect(r.urls.map((u) => u.loc)).toEqual(['https://e.com/ok']);
    expect(r.invalidLocs).toBe(1);
  });
});
