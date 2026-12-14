import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPinnedFetch, pinnedLookup } from '../../worker/security/pinned-fetch';
import { RequestBudget, SafeFetchError, safeFetch, type SafeFetchDeps } from '../../worker/security/safe-fetch';

type Answers = Array<{ address: string; family: 4 | 6 }>;
const resolver = (answers: Answers) => (_host: string, cb: (err: NodeJS.ErrnoException | null, a: Answers) => void) => cb(null, answers);

let server: Server;
let origin = '';
let hits = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    hits++;
    if (req.url === '/gzip') {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
      return res.end(gzipSync('<p>compressed</p>'));
    }
    if (req.url === '/redirect') {
      res.writeHead(301, { location: '/gzip' });
      return res.end();
    }
    if (req.url === '/slow') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('start');
      return; // never ends
    }
    res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': ['a=1', 'b=2'] });
    res.end('<p>hello</p>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const lookupResult = (answers: Answers, all: boolean) =>
  new Promise<{ err: Error | null; value: unknown }>((resolve) => {
    pinnedLookup(resolver(answers))('site.example', { all }, (err, value) => resolve({ err, value }));
  });

describe('pinnedLookup (connect-time address check)', () => {
  it('hands the socket only addresses that were just verified as public', async () => {
    const answers: Answers = [{ address: '93.184.216.34', family: 4 }, { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 }];
    expect((await lookupResult(answers, true)).value).toEqual(answers);
    expect((await lookupResult(answers, false)).value).toBe('93.184.216.34');
  });

  it.each([
    ['loopback', [{ address: '127.0.0.1', family: 4 }]],
    ['cloud metadata', [{ address: '169.254.169.254', family: 4 }]],
    ['private mixed with public', [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }]],
    ['IPv6 unique-local', [{ address: 'fd00::1', family: 6 }]],
  ] as Array<[string, Answers]>)('refuses %s answers', async (_label, answers) => {
    const { err } = await lookupResult(answers, true);
    expect(err?.name).toBe('BlockedAddressError');
  });

  it('reports an empty answer as not found', async () => {
    const { err } = await lookupResult([], true);
    expect((err as NodeJS.ErrnoException).code).toBe('ENOTFOUND');
  });
});

describe('createPinnedFetch', () => {
  it('refuses to connect when the hostname now resolves to a private address (DNS rebinding)', async () => {
    const before = hits;
    const pinned = createPinnedFetch({ resolveAll: resolver([{ address: '127.0.0.1', family: 4 }]) });
    const port = new URL(origin).port;
    const err = await pinned(`http://rebind.example:${port}/`, { method: 'GET' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SafeFetchError);
    expect((err as SafeFetchError).code).toBe('blocked_target');
    expect(hits).toBe(before); // the request never reached the private server
  });

  it('safeFetch reports a rebinding between the DNS pre-check and the connection as a blocked target', async () => {
    const deps: SafeFetchDeps = {
      // Pre-check sees a public address; the connection-time lookup sees loopback.
      resolver: async (_h, type) => (type === 'A' ? ['93.184.216.34'] : []),
      fetch: createPinnedFetch({ resolveAll: resolver([{ address: '127.0.0.1', family: 4 }]) }),
      allowOrigins: [],
      budget: new RequestBudget(10),
      hostChecks: new Map(),
    };
    // The pinned lookup refuses before any socket is opened, so no server is needed on port 80.
    const err = await safeFetch('http://rebind.example/', {}, deps).catch((e: unknown) => e);
    expect((err as SafeFetchError).code).toBe('blocked_target');
  });

  it('serves allow-listed development origins without the address check', async () => {
    const pinned = createPinnedFetch({ allowOrigins: [origin] });
    const res = await pinned(`${origin}/`, { method: 'GET', headers: { 'user-agent': 'test' } });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('<p>hello</p>');
    expect(res.headers.get('content-type')).toBe('text/html');
  });

  it('decodes gzip like fetch() and keeps the content-encoding header for the report', async () => {
    const res = await createPinnedFetch({ allowOrigins: [origin] })(`${origin}/gzip`, { method: 'GET' });
    expect(res.headers.get('content-encoding')).toBe('gzip');
    expect(await res.text()).toBe('<p>compressed</p>');
  });

  it('does not follow redirects (safeFetch re-validates every hop itself)', async () => {
    const res = await createPinnedFetch({ allowOrigins: [origin] })(`${origin}/redirect`, { method: 'GET', redirect: 'manual' });
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/gzip');
  });

  it('HEAD returns no body', async () => {
    const res = await createPinnedFetch({ allowOrigins: [origin] })(`${origin}/`, { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
  });

  it('an abort during the body ends the read instead of hanging', async () => {
    const controller = new AbortController();
    const res = await createPinnedFetch({ allowOrigins: [origin] })(`${origin}/slow`, { method: 'GET', signal: controller.signal });
    const reader = res.body!.getReader();
    await reader.read();
    setTimeout(() => controller.abort(), 20);
    await expect(reader.read()).rejects.toBeTruthy();
  });
});
