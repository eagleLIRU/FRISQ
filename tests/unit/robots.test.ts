import { describe, expect, it } from 'vitest';
import { AI_BOTS } from '../../shared/ai-bots';
import { aiBotAccess, evaluateRobots, parseRobots } from '../../worker/engine/robots';

const allowed = (txt: string, agent: string, url: string) => evaluateRobots(parseRobots(txt), agent, url).allowed;

describe('parseRobots', () => {
  it('groups consecutive user-agent lines and reads sitemaps globally', () => {
    const r = parseRobots(`User-agent: a\nUser-agent: b\nDisallow: /x\n\nSitemap: https://e.com/s.xml\nuser-agent: c\nallow: /`);
    expect(r.groups).toHaveLength(2);
    expect(r.groups[0]?.agents).toEqual(['a', 'b']);
    expect(r.sitemaps).toEqual(['https://e.com/s.xml']);
  });
  it('handles BOM, CRLF, comments, odd spacing and case', () => {
    const r = parseRobots('﻿USER-AGENT : * # everyone\r\nDISALLOW:/private # secret\r\n#full comment\r\n');
    expect(r.groups[0]?.rules).toEqual([{ type: 'disallow', path: '/private', line: 2 }]);
    expect(r.invalidLines).toBe(0);
  });
  it('counts malformed lines and rules before any user-agent', () => {
    const r = parseRobots('Disallow: /x\nthis is junk\nUser-agent: *\nDisallow: /y');
    expect(r.invalidLines).toBe(2);
    expect(r.groups).toHaveLength(1);
  });
  it('reads crawl-delay', () => {
    const r = parseRobots('User-agent: *\nCrawl-delay: 5');
    expect(r.groups[0]?.crawlDelay).toBe(5);
  });
  it('is bounded: ignores rules beyond the cap', () => {
    const txt = 'User-agent: *\n' + Array.from({ length: 5000 }, (_, i) => `Disallow: /p${i}`).join('\n');
    const r = parseRobots(txt);
    expect(r.groups[0]?.rules.length).toBeLessThanOrEqual(2000);
    expect(r.truncated).toBe(true);
  });
});

describe('evaluateRobots — matching semantics', () => {
  it('allows everything when there is no matching group or no rules', () => {
    expect(allowed('', 'WebDocBot', 'https://e.com/a')).toBe(true);
    expect(allowed('User-agent: other\nDisallow: /', 'WebDocBot', 'https://e.com/a')).toBe(true);
    expect(allowed('User-agent: *\nDisallow:', 'WebDocBot', 'https://e.com/a')).toBe(true);
  });
  it('applies prefix disallow rules', () => {
    const t = 'User-agent: *\nDisallow: /admin';
    expect(allowed(t, 'x', 'https://e.com/admin')).toBe(false);
    expect(allowed(t, 'x', 'https://e.com/admin/users')).toBe(false);
    expect(allowed(t, 'x', 'https://e.com/administrator')).toBe(false);
    expect(allowed(t, 'x', 'https://e.com/public')).toBe(true);
  });
  it('longest match wins, allow wins ties', () => {
    const t = 'User-agent: *\nDisallow: /a\nAllow: /a/b\nDisallow: /a/b/c';
    expect(allowed(t, 'x', 'https://e.com/a/z')).toBe(false);
    expect(allowed(t, 'x', 'https://e.com/a/b/z')).toBe(true);
    expect(allowed(t, 'x', 'https://e.com/a/b/c/d')).toBe(false);
    expect(allowed('User-agent: *\nDisallow: /p\nAllow: /p', 'x', 'https://e.com/p')).toBe(true);
  });
  it('supports * wildcards and $ anchors, and matches the query string', () => {
    const t = 'User-agent: *\nDisallow: /*.pdf$\nDisallow: /search?*q=\nDisallow: /tmp*/cache';
    expect(allowed(t, 'x', 'https://e.com/files/a.pdf')).toBe(false);
    expect(allowed(t, 'x', 'https://e.com/files/a.pdf?x=1')).toBe(true);
    expect(allowed(t, 'x', 'https://e.com/search?page=2&q=cats')).toBe(false);
    expect(allowed(t, 'x', 'https://e.com/tmp123/cache')).toBe(false);
    expect(allowed(t, 'x', 'https://e.com/other')).toBe(true);
  });
  it('treats rule text as literal, not regex', () => {
    expect(allowed('User-agent: *\nDisallow: /a.b(c)+', 'x', 'https://e.com/aXb(c)+')).toBe(true);
    expect(allowed('User-agent: *\nDisallow: /a.b(c)+', 'x', 'https://e.com/a.b(c)+')).toBe(false);
  });
  it('specific agent group overrides * and token match is case-insensitive', () => {
    const t = 'User-agent: *\nDisallow: /\n\nUser-agent: WebDocBot\nAllow: /';
    expect(allowed(t, 'webdocbot', 'https://e.com/a')).toBe(true);
    expect(allowed(t, 'Googlebot', 'https://e.com/a')).toBe(false);
  });
  it('merges multiple groups for the same agent', () => {
    const t = 'User-agent: bot\nDisallow: /a\n\nUser-agent: bot\nDisallow: /b';
    expect(allowed(t, 'bot', 'https://e.com/a')).toBe(false);
    expect(allowed(t, 'bot', 'https://e.com/b')).toBe(false);
    expect(allowed(t, 'bot', 'https://e.com/c')).toBe(true);
  });
  it('reports the rule that decided the outcome', () => {
    const r = evaluateRobots(parseRobots('User-agent: *\nDisallow: /secret'), 'x', 'https://e.com/secret/1');
    expect(r.allowed).toBe(false);
    expect(r.rule).toMatchObject({ type: 'disallow', path: '/secret' });
  });
});

describe('aiBotAccess', () => {
  const find = (rows: ReturnType<typeof aiBotAccess>, token: string) => rows.find((r) => r.token === token)!;

  it('reports allowed/unspecified for permissive or missing robots.txt', () => {
    const rows = aiBotAccess(parseRobots(''));
    expect(rows).toHaveLength(AI_BOTS.length);
    expect(rows.every((r) => r.access === 'allowed' && r.source === 'none')).toBe(true);
  });
  it('detects explicit full blocks per bot while leaving others allowed', () => {
    const rows = aiBotAccess(parseRobots('User-agent: GPTBot\nDisallow: /\n\nUser-agent: ClaudeBot\nDisallow: /\n\nUser-agent: *\nAllow: /'));
    expect(find(rows, 'GPTBot')).toMatchObject({ access: 'blocked', source: 'explicit' });
    expect(find(rows, 'ClaudeBot')).toMatchObject({ access: 'blocked', source: 'explicit' });
    expect(find(rows, 'PerplexityBot')).toMatchObject({ access: 'allowed', source: 'wildcard' });
  });
  it('inherits a wildcard block', () => {
    const rows = aiBotAccess(parseRobots('User-agent: *\nDisallow: /'));
    expect(rows.every((r) => r.access === 'blocked' && r.source === 'wildcard')).toBe(true);
  });
  it('marks partial access when only some paths are disallowed', () => {
    const rows = aiBotAccess(parseRobots('User-agent: OAI-SearchBot\nDisallow: /private/'));
    expect(find(rows, 'OAI-SearchBot')).toMatchObject({ access: 'partial', source: 'explicit' });
  });
  it('an explicit Allow: / overrides a wildcard block for that bot', () => {
    const rows = aiBotAccess(parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: ChatGPT-User\nAllow: /'));
    expect(find(rows, 'ChatGPT-User')).toMatchObject({ access: 'allowed', source: 'explicit' });
  });
});

describe('hostile robots.txt patterns', () => {
  it('evaluates catastrophic wildcard patterns in linear time (no regex backtracking)', () => {
    const evil = parseRobots(`User-agent: *\nDisallow: /${'*a'.repeat(40)}*b\nDisallow: /${'*'.repeat(200)}x$\n`);
    const url = `https://e.com/${'a'.repeat(4000)}`;
    const t0 = performance.now();
    const d = evaluateRobots(evil, 'x', url);
    expect(performance.now() - t0).toBeLessThan(250);
    expect(d.allowed).toBe(true); // neither pattern matches: there is no "b" and the path does not end in "x"
  });
  it('still matches wildcard and anchor semantics exactly', () => {
    const r = parseRobots('User-agent: *\nDisallow: /a*b*c\nDisallow: /*.pdf$\nDisallow: /exact$\nDisallow: /pre*');
    const ok = (u: string) => evaluateRobots(r, 'x', `https://e.com${u}`).allowed;
    expect(ok('/aXXbYYc')).toBe(false);
    expect(ok('/aXXbYY')).toBe(true);
    expect(ok('/abc/more')).toBe(false); // prefix semantics: /a*b*c matches /abc...
    expect(ok('/dir/file.pdf')).toBe(false);
    expect(ok('/dir/file.pdf?x=1')).toBe(true);
    expect(ok('/exact')).toBe(false);
    expect(ok('/exactly')).toBe(true);
    expect(ok('/prefix/anything')).toBe(false);
  });
  it('ignores absurdly long rules instead of evaluating them', () => {
    const r = parseRobots(`User-agent: *\nDisallow: /${'a'.repeat(5000)}`);
    expect(r.groups[0]?.rules).toHaveLength(0);
    expect(r.invalidLines).toBe(1);
  });
});
