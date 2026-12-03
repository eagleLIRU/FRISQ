import { describe, expect, it, vi } from 'vitest';
import { createDohResolver } from '../../worker/security/dns';
import { RequestBudget, SafeFetchError, safeFetch, type Resolver, type SafeFetchDeps } from '../../worker/security/safe-fetch';

type Route = Response | ((url: string, init: RequestInit) => Response | Promise<Response>);

function html(body = '<html></html>', init: ResponseInit = {}): Response {
  return new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, ...init });
}
function redirect(to: string, status = 301): Response {
  return new Response(null, { status, headers: { location: to } });
}

function makeDeps(routes: Record<string, Route>, dns: Record<string, { A?: string[]; AAAA?: string[] }> = {}, extra: Partial<SafeFetchDeps> = {}) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = routes[url];
    if (!r) return new Response('not found', { status: 404 });
    return typeof r === 'function' ? r(url, init) : r.clone();
  });
  const resolver = vi.fn<Resolver>(async (host, type) => {
    const entry = dns[host];
    if (!entry) return type === 'A' ? ['93.184.216.34'] : [];
    return entry[type] ?? [];
  });
  const deps: SafeFetchDeps = {
    fetch: fetchFn,
    resolver,
    allowOrigins: [],
    budget: new RequestBudget(50),
    hostChecks: new Map(),
    ...extra,
  };
  return { deps, calls, fetchFn, resolver };
}

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'no-error';
  } catch (e) {
    return e instanceof SafeFetchError ? e.code : `unexpected:${String(e)}`;
  }
};

describe('safeFetch — happy path', () => {
  it('returns status, lowercase headers, and body; sends a bot UA and no credentials', async () => {
    const { deps, calls } = makeDeps({ 'https://example.com/': html('<h1>hi</h1>', { headers: { 'content-type': 'text/html', 'X-Powered-By': 'Test' } }) });
    const res = await safeFetch('https://example.com/', {}, deps);
    expect(res.status).toBe(200);
    expect(res.body).toBe('<h1>hi</h1>');
    expect(res.headers['x-powered-by']).toBe('Test');
    expect(res.finalUrl).toBe('https://example.com/');
    expect(res.truncated).toBe(false);
    const init = calls[0]!.init;
    expect(init.redirect).toBe('manual');
    const h = new Headers(init.headers);
    expect(h.get('user-agent')).toMatch(/WebDocBot/);
    expect(h.get('cookie')).toBeNull();
    expect(h.get('authorization')).toBeNull();
  });

  it('HEAD requests read no body', async () => {
    const { deps } = makeDeps({ 'https://example.com/': html('x'.repeat(100)) });
    const res = await safeFetch('https://example.com/', { method: 'HEAD' }, deps);
    expect(res.body).toBe('');
    expect(res.bodySkipped).toBe('head');
  });

  it('skips bodies of non-text content types', async () => {
    const { deps } = makeDeps({ 'https://example.com/a.png': new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } }) });
    const res = await safeFetch('https://example.com/a.png', {}, deps);
    expect(res.body).toBe('');
    expect(res.bodySkipped).toBe('not_text');
  });
});

describe('safeFetch — destination validation', () => {
  it('blocks private IP literals without issuing any request', async () => {
    const { deps, fetchFn, resolver } = makeDeps({});
    expect(await code(safeFetch('http://10.0.0.1/', {}, deps))).toBe('blocked_target');
    expect(await code(safeFetch('http://169.254.169.254/latest/meta-data', {}, deps))).toBe('blocked_target');
    expect(await code(safeFetch('http://[::1]/', {}, deps))).toBe('blocked_target');
    expect(fetchFn).not.toHaveBeenCalled();
    expect(resolver).not.toHaveBeenCalled();
  });

  it('blocks hostnames that resolve to private A or AAAA records (DNS rebinding style)', async () => {
    const dns = {
      'evil.example.org': { A: ['10.0.0.7'] },
      'v6.example.org': { A: ['93.184.216.34'], AAAA: ['::1'] },
      'mixed.example.org': { A: ['93.184.216.34', '192.168.1.1'] },
      'meta.example.org': { A: ['169.254.169.254'] },
    };
    const { deps, fetchFn } = makeDeps({}, dns);
    for (const h of Object.keys(dns)) {
      expect(await code(safeFetch(`https://${h}/`, {}, deps)), h).toBe('blocked_target');
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('reports dns_not_found when a hostname has no addresses', async () => {
    const { deps } = makeDeps({}, { 'nope.example.org': { A: [], AAAA: [] } });
    expect(await code(safeFetch('https://nope.example.org/', {}, deps))).toBe('dns_not_found');
  });

  it('fails closed when DNS is unavailable', async () => {
    const resolver: Resolver = async () => {
      throw new SafeFetchError('dns_unavailable', 'DNS lookup failed');
    };
    const { deps, fetchFn } = makeDeps({}, {}, { resolver });
    expect(await code(safeFetch('https://example.com/', {}, deps))).toBe('dns_unavailable');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('rejects bad schemes, credentials and odd ports', async () => {
    const { deps, fetchFn } = makeDeps({});
    expect(await code(safeFetch('file:///etc/passwd', {}, deps))).toBe('blocked_target');
    expect(await code(safeFetch('https://u:p@example.com/', {}, deps))).toBe('blocked_target');
    expect(await code(safeFetch('https://example.com:22/', {}, deps))).toBe('blocked_target');
    expect(await code(safeFetch('not a url', {}, deps))).toBe('invalid_url');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('checks each host once per deps instance (no repeated lookups)', async () => {
    const { deps, resolver } = makeDeps({ 'https://example.com/a': html(), 'https://example.com/b': html() });
    await safeFetch('https://example.com/a', {}, deps);
    await safeFetch('https://example.com/b', {}, deps);
    expect(resolver).toHaveBeenCalledTimes(2); // A + AAAA, once
  });

  it('allows an exact dev-allow-listed loopback origin without DNS', async () => {
    const { deps, resolver } = makeDeps({ 'http://127.0.0.1:4599/': html('ok') }, {}, { allowOrigins: ['http://127.0.0.1:4599'] });
    const res = await safeFetch('http://127.0.0.1:4599/', {}, deps);
    expect(res.body).toBe('ok');
    expect(resolver).not.toHaveBeenCalled();
  });
});

describe('safeFetch — redirects are re-validated at every hop', () => {
  it('follows a chain, resolves relative locations and records hops', async () => {
    const { deps } = makeDeps({
      'http://example.com/': redirect('https://example.com/'),
      'https://example.com/': redirect('/home', 302),
      'https://example.com/home': html('home'),
    });
    const res = await safeFetch('http://example.com/', {}, deps);
    expect(res.finalUrl).toBe('https://example.com/home');
    expect(res.hops.map((h) => [h.status, h.to])).toEqual([
      [301, 'https://example.com/'],
      [302, 'https://example.com/home'],
    ]);
  });

  it('blocks a redirect to a private IP and never fetches it', async () => {
    const { deps, calls } = makeDeps({ 'https://example.com/': redirect('http://169.254.169.254/latest/meta-data/') });
    expect(await code(safeFetch('https://example.com/', {}, deps))).toBe('blocked_target');
    expect(calls.map((c) => c.url)).toEqual(['https://example.com/']);
  });

  it('blocks a redirect to a hostname that resolves privately', async () => {
    const { deps, calls } = makeDeps({ 'https://example.com/': redirect('https://internal.example.org/') }, { 'internal.example.org': { A: ['10.1.2.3'] } });
    expect(await code(safeFetch('https://example.com/', {}, deps))).toBe('blocked_target');
    expect(calls).toHaveLength(1);
  });

  it('blocks redirects to non-http schemes, credentials and unusual ports', async () => {
    for (const target of ['file:///etc/passwd', 'ftp://example.com/', 'https://a:b@example.com/', 'https://example.com:8080/', 'javascript:alert(1)']) {
      const { deps } = makeDeps({ 'https://example.com/': redirect(target) });
      expect(await code(safeFetch('https://example.com/', {}, deps)), target).toBe('blocked_target');
    }
  });

  it('stops after maxRedirects and exposes the hop chain', async () => {
    const routes: Record<string, Route> = {};
    for (let i = 0; i < 10; i++) routes[`https://example.com/${i}`] = redirect(`/${i + 1}`);
    const { deps } = makeDeps(routes);
    try {
      await safeFetch('https://example.com/0', { maxRedirects: 3 }, deps);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(SafeFetchError);
      expect((e as SafeFetchError).code).toBe('too_many_redirects');
      expect((e as SafeFetchError).hops).toHaveLength(3);
    }
  });

  it('detects redirect loops', async () => {
    const { deps } = makeDeps({ 'https://example.com/a': redirect('/b'), 'https://example.com/b': redirect('/a') });
    expect(await code(safeFetch('https://example.com/a', {}, deps))).toBe('redirect_loop');
  });

  it('returns 3xx without Location as the final response', async () => {
    const { deps } = makeDeps({ 'https://example.com/': new Response(null, { status: 302 }) });
    const res = await safeFetch('https://example.com/', {}, deps);
    expect(res.status).toBe(302);
    expect(res.hops).toHaveLength(0);
  });
});

describe('safeFetch — resource limits', () => {
  it('truncates oversized bodies at maxBytes and flags it', async () => {
    const big = 'a'.repeat(5000);
    const { deps } = makeDeps({ 'https://example.com/': html(big) });
    const res = await safeFetch('https://example.com/', { maxBytes: 1000 }, deps);
    expect(res.body.length).toBe(1000);
    expect(res.bytes).toBe(1000);
    expect(res.truncated).toBe(true);
  });

  it('stops pulling a huge/endless stream once the cap is hit', async () => {
    let pulled = 0;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024).fill(97));
        if (pulled > 10_000) controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    // A function route returns the stream untouched (Response.clone() would tee it and mask cancellation).
    const { deps } = makeDeps({ 'https://example.com/': () => new Response(stream, { headers: { 'content-type': 'text/html' } }) });
    const res = await safeFetch('https://example.com/', { maxBytes: 4096 }, deps);
    expect(res.truncated).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(50);
  });

  it('times out slow responses', async () => {
    const slow = (_u: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    const { deps } = makeDeps({ 'https://example.com/': slow });
    const started = Date.now();
    expect(await code(safeFetch('https://example.com/', { timeoutMs: 60 }, deps))).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('times out when the body stalls after headers', async () => {
    const stalled = (_u: string, init: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('partial'));
          init.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
        },
      });
      return new Response(stream, { headers: { 'content-type': 'text/html' } });
    };
    const { deps } = makeDeps({ 'https://example.com/': stalled });
    expect(await code(safeFetch('https://example.com/', { timeoutMs: 60 }, deps))).toBe('timeout');
  });

  it('maps network failures to network_error', async () => {
    const boom = () => {
      throw new TypeError('connect ECONNREFUSED');
    };
    const { deps } = makeDeps({ 'https://example.com/': boom });
    expect(await code(safeFetch('https://example.com/', {}, deps))).toBe('network_error');
  });

  it('enforces the request budget across redirects and DNS lookups', async () => {
    const { deps } = makeDeps({ 'https://example.com/': redirect('/a'), 'https://example.com/a': html() }, {}, { budget: new RequestBudget(1) });
    // the first fetch uses the only unit; following the redirect needs another
    expect(await code(safeFetch('https://example.com/', {}, deps))).toBe('budget_exhausted');
  });
});

describe('createDohResolver', () => {
  const dohResponse = (json: unknown, status = 200) => new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/dns-json' } });

  it('parses A answers, ignores CNAMEs and junk, and consumes budget', async () => {
    const budget = new RequestBudget(5);
    const fetchFn = vi.fn(async () =>
      dohResponse({ Status: 0, Answer: [{ type: 5, data: 'alias.example.com.' }, { type: 1, data: '93.184.216.34' }, { type: 1, data: 'not-an-ip' }] }),
    );
    const resolve = createDohResolver({ fetch: fetchFn as unknown as typeof fetch, budget });
    expect(await resolve('example.com', 'A')).toEqual(['93.184.216.34']);
    expect(budget.used).toBe(1);
    const calledUrl = String((fetchFn.mock.calls[0] as unknown[])[0]);
    expect(calledUrl).toContain('name=example.com');
    expect(calledUrl).toContain('type=A');
  });

  it('returns [] for NXDOMAIN / empty answers and throws on server failure', async () => {
    const budget = new RequestBudget(10);
    const nx = createDohResolver({ fetch: (async () => dohResponse({ Status: 3 })) as unknown as typeof fetch, budget });
    expect(await nx('nope.example.com', 'A')).toEqual([]);
    const sf = createDohResolver({ fetch: (async () => dohResponse({ Status: 2 })) as unknown as typeof fetch, budget });
    await expect(sf('x.example.com', 'A')).rejects.toMatchObject({ code: 'dns_unavailable' });
    const http500 = createDohResolver({ fetch: (async () => dohResponse({}, 500)) as unknown as typeof fetch, budget });
    await expect(http500('x.example.com', 'A')).rejects.toMatchObject({ code: 'dns_unavailable' });
    const bad = createDohResolver({ fetch: (async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch, budget });
    await expect(bad('x.example.com', 'A')).rejects.toMatchObject({ code: 'dns_unavailable' });
  });
});
