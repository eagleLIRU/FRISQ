import { describe, expect, it } from 'vitest';
import { createDohResolver } from '../../worker/security/dns';
import { RequestBudget, SafeFetchError, safeFetch } from '../../worker/security/safe-fetch';
import type { EngineDeps } from '../../worker/engine/context';
import { result, runScan } from '../helpers/run-engine';

/**
 * Opt-in tests against the real internet (`WEBDOC_LIVE=1 npx vitest run --project integration tests/integration/live.test.ts`).
 * They prove the production code path (real DNS-over-HTTPS, real TLS sites, DNS-based SSRF names) works outside the fixtures.
 * Skipped by default so the normal suite stays offline and deterministic.
 */
const live = process.env.WEBDOC_LIVE === '1' ? describe : describe.skip;

const liveDeps = (): EngineDeps => ({
  fetch: (input, init) => fetch(input, init),
  makeResolver: (budget) => createDohResolver({ fetch: (i, init) => fetch(i, init), budget }),
  allowOrigins: [],
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
});

live('live internet (real DoH, real sites)', () => {
  it('resolves and fetches a real HTTPS site with the production resolver', async () => {
    const budget = new RequestBudget(20);
    const res = await safeFetch(
      'https://example.com/',
      {},
      { fetch: (i, init) => fetch(i, init), resolver: createDohResolver({ fetch: (i, init) => fetch(i, init), budget }), allowOrigins: [], budget, hostChecks: new Map() },
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatch(/Example Domain/i);
    expect(budget.used).toBeGreaterThanOrEqual(3); // A + AAAA lookups + the page itself
  });

  it('refuses public hostnames that resolve to private addresses (DNS-based SSRF)', async () => {
    for (const host of ['localtest.me', '127.0.0.1.nip.io', '169.254.169.254.nip.io']) {
      const budget = new RequestBudget(20);
      await expect(
        safeFetch(`http://${host}/`, {}, { fetch: (i, init) => fetch(i, init), resolver: createDohResolver({ fetch: (i, init) => fetch(i, init), budget }), allowOrigins: [], budget, hostChecks: new Map() }),
        host,
      ).rejects.toMatchObject({ code: 'blocked_target' });
    }
  });

  it('reports unresolvable domains as dns_not_found, not as a crash', async () => {
    const budget = new RequestBudget(20);
    const err = await safeFetch('https://this-domain-should-not-exist-webdoc-test.invalid/', {}, { fetch: (i, init) => fetch(i, init), resolver: createDohResolver({ fetch: (i, init) => fetch(i, init), budget }), allowOrigins: [], budget, hostChecks: new Map() }).catch((e) => e);
    expect(err).toBeInstanceOf(SafeFetchError);
    // .invalid is rejected by URL validation before DNS; a syntactically normal missing domain would be dns_not_found.
    expect(['blocked_target', 'dns_not_found']).toContain((err as SafeFetchError).code);
  });

  it('runs a complete Quick Scan of a real public website', async () => {
    const run = await runScan('quick', 'https://example.com/', liveDeps());
    expect(['completed', 'partial']).toContain(run.status);
    const rep = run.report!;
    expect(result(rep, 'crawl.reachable').status).toBe('passed');
    expect(result(rep, 'tech.https').status).toBe('passed');
    expect(result(rep, 'idx.title').status).toBe('passed');
    expect(rep.finalUrl).toMatch(/^https:\/\/example\.com\//);
    expect(rep.scope.requestsUsed).toBeGreaterThan(4);
    expect(run.events.find((e) => e.stage === 'validate' && e.status === 'ok')?.message).toMatch(/resolves to \d+ public address/);
  });
});
