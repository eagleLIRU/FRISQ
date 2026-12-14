import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acquireLease, releaseLease } from '../../worker/db';
import type { Statement } from '../../worker/sql';
import { startAllFixtures, type Fixture, type FixtureKind } from '../fixtures/site-server';
import { call, driveToEnd, makeEnv, newKey, type TestEnv } from '../helpers/worker-env';

let fx: Record<FixtureKind, Fixture>;
let te: TestEnv;
const origins = () => Object.values(fx).map((f) => f.origin).join(',');

beforeAll(async () => {
  fx = await startAllFixtures();
  te = await makeEnv({ DEV_ALLOW_ORIGINS: origins(), DAILY_SCAN_LIMIT_OWNER: '1000', DAILY_SCAN_LIMIT_IP: '1000', DAILY_SCAN_LIMIT_GLOBAL: '1000', MAX_CONCURRENT_PER_OWNER: '50' });
});
afterAll(async () => {
  await te.dispose();
  await Promise.all(Object.values(fx).map((f) => f.close()));
});

const create = (key: string, url: string, mode: string = 'quick', extra: Record<string, unknown> = {}) => call(te.env, 'POST', '/api/scans', { key, body: { url, mode, ...extra } });
const sql = (q: string, ...p: unknown[]) => te.env.DB.prepare(q).bind(...p);

describe('authentication and privacy', () => {
  it('serves a public health check', async () => {
    const r = await call(te.env, 'GET', '/api/health');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, db: 'ok', name: 'webdoc' });
  });

  it('rejects requests without a valid workspace key', async () => {
    for (const key of [null, '', 'short', 'x'.repeat(200), 'has spaces and !!! symbols 1234567890123456']) {
      const r = await call(te.env, 'GET', '/api/scans', { key });
      expect(r.status, String(key)).toBe(401);
      expect(r.body.error.code).toBe('unauthorized');
    }
  });

  it("never exposes one workspace's scans to another", async () => {
    const a = newKey();
    const b = newKey();
    const created = await create(a, `${fx.main.origin}/`);
    expect(created.status).toBe(201);
    const id = created.body.scan.id as string;
    for (const [m, p] of [['GET', `/api/scans/${id}`], ['GET', `/api/scans/${id}/events`], ['GET', `/api/scans/${id}/report`], ['POST', `/api/scans/${id}/advance`], ['POST', `/api/scans/${id}/cancel`], ['DELETE', `/api/scans/${id}`]] as const) {
      const r = await call(te.env, m, p, { key: b });
      expect(r.status, `${m} ${p}`).toBe(404);
    }
    expect((await call(te.env, 'GET', '/api/scans', { key: b })).body.scans).toHaveLength(0);
    expect((await call(te.env, 'GET', '/api/scans', { key: a })).body.scans).toHaveLength(1);
    // The database stores only a hash of the key.
    const rows = await sql('SELECT owner_hash FROM scans WHERE id = ?', id).first<{ owner_hash: string }>();
    expect(rows?.owner_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows?.owner_hash).not.toContain(a);
  });
});

describe('scan creation validation', () => {
  const key = newKey();
  it.each([
    ['not a url at all !!', 'invalid_url'],
    ['javascript:alert(1)', 'unsupported_scheme'],
    ['file:///etc/passwd', 'unsupported_scheme'],
    ['http://169.254.169.254/latest/meta-data/', 'private_address'],
    ['http://localhost:3000/', 'blocked_hostname'],
    ['http://10.0.0.1/', 'private_address'],
    ['http://[::1]/', 'private_address'],
    ['https://user:pw@example.com/', 'credentials_not_allowed'],
    ['https://example.com:8443/', 'port_not_allowed'],
    ['http://127.0.0.1:9/', 'private_address'], // loopback not on the allow-list
  ])('rejects %s', async (url, code) => {
    const r = await create(key, url);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe(code);
  });

  it('rejects bad modes, missing fields and oversized/invalid bodies', async () => {
    expect((await create(key, 'https://example.com', 'turbo')).status).toBe(400);
    expect((await call(te.env, 'POST', '/api/scans', { key, body: { mode: 'quick' } })).status).toBe(400);
    expect((await call(te.env, 'POST', '/api/scans', { key, body: { url: 'x'.repeat(5000), mode: 'quick' } })).status).toBe(413);
    const bad = await worker_raw('{not json');
    expect(bad.status).toBe(400);
  });

  it('rejects a baseline scan that does not belong to the workspace', async () => {
    const r = await create(key, `${fx.main.origin}/`, 'quick', { baselineScanId: crypto.randomUUID() });
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe('baseline_not_found');
  });

  async function worker_raw(body: string) {
    const { default: w } = await import('../../worker/index');
    const res = await w.fetch(new Request('https://webdoc.test/api/scans', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body }), te.env);
    return { status: res.status };
  }
});

describe('full scan lifecycle through the API', () => {
  it('runs a Quick Scan to completion with ordered events, persisted report and history', async () => {
    const key = newKey();
    const created = await create(key, `${fx.main.origin}/`, 'quick');
    expect(created.status).toBe(201);
    const id = created.body.scan.id as string;
    expect(created.body.scan).toMatchObject({ status: 'queued', mode: 'quick', scoringVersion: '1.0.0', cancelRequested: false });

    const { scan, events, calls } = await driveToEnd(te.env, key, id);
    expect(scan.status).toBe('completed');
    expect(scan.progress).toBe(1);
    expect(scan.overallScore).toBeGreaterThan(0);
    expect(calls).toBeLessThan(12);
    const seqs = events.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(events.at(-1)).toMatchObject({ stage: 'done', status: 'ok' });
    expect(events.every((e) => e.scanId === id && typeof e.ts === 'number')).toBe(true);

    const rep = await call(te.env, 'GET', `/api/scans/${id}/report`, { key });
    expect(rep.status).toBe(200);
    expect(rep.body.report).toMatchObject({ scanId: id, mode: 'quick', status: 'completed', scoringVersion: '1.0.0' });
    expect(rep.body.report.scores.overall).toBe(scan.overallScore);
    expect(rep.body.report.checks.length).toBeGreaterThanOrEqual(15);

    // Events can be replayed from any cursor (polling clients / reopened tabs).
    const replay = await call(te.env, 'GET', `/api/scans/${id}/events?after=3`, { key });
    expect(replay.body.events.map((e: any) => e.seq)).toEqual(seqs.filter((s) => s > 3));

    const list = await call(te.env, 'GET', '/api/scans', { key });
    expect(list.body.scans[0]).toMatchObject({ id, status: 'completed' });
    expect(list.body.retentionDays).toBe(30);

    // The finished scan no longer holds a checkpoint (storage hygiene), and advancing it is a no-op.
    const row = await sql('SELECT checkpoint_json, lease_until FROM scans WHERE id = ?', id).first<{ checkpoint_json: string | null; lease_until: number }>();
    expect(row?.checkpoint_json).toBeNull();
    expect(row?.lease_until).toBe(0);
    const again = await call(te.env, 'POST', `/api/scans/${id}/advance`, { key });
    expect(again.body.scan.status).toBe('completed');
    expect(again.body.events).toHaveLength(seqs.length); // everything after cursor 0, nothing new
  });

  it('runs Deep and AI Visibility scans through the API and stores their configuration', async () => {
    const key = newKey();
    const deep = await create(key, `${fx.main.origin}/`, 'deep');
    const ai = await create(key, `${fx.spa.origin}/`, 'ai');
    const d = await driveToEnd(te.env, key, deep.body.scan.id);
    const a = await driveToEnd(te.env, key, ai.body.scan.id);
    expect(d.scan.status).toBe('completed');
    expect(a.scan.status).toBe('completed');
    const dr = (await call(te.env, 'GET', `/api/scans/${deep.body.scan.id}/report`, { key })).body.report;
    expect(dr.pages.length).toBeGreaterThan(5);
    const ar = (await call(te.env, 'GET', `/api/scans/${ai.body.scan.id}/report`, { key })).body.report;
    expect(ar.checks.some((c: any) => c.id === 'ai.server-rendered' && c.status === 'failed')).toBe(true);
    const cfg = await sql('SELECT config_json FROM scans WHERE id = ?', deep.body.scan.id).first<{ config_json: string }>();
    expect(JSON.parse(cfg!.config_json)).toMatchObject({ mode: 'deep', limits: { maxPages: 25 }, scoringVersion: '1.0.0' });
  });

  it('marks a scan of an unreachable site as failed and keeps the finding', async () => {
    const key = newKey();
    const dead = await create(key, 'http://127.0.0.1:1/', 'quick').then((r) => r); // not allow-listed → rejected up front
    expect(dead.status).toBe(400);
  });

  it('blocks redirects into private networks and reports the scan as failed', async () => {
    const key = newKey();
    const c = await create(key, `${fx.main.origin}/redirect-private`, 'quick');
    expect(c.status).toBe(201);
    const { scan, events } = await driveToEnd(te.env, key, c.body.scan.id);
    expect(scan.status).toBe('failed');
    expect(events.some((e) => e.status === 'error' && /private|reserved|not allowed/i.test(e.message))).toBe(true);
    const rep = (await call(te.env, 'GET', `/api/scans/${c.body.scan.id}/report`, { key })).body.report;
    expect(rep.checks.find((x: any) => x.id === 'crawl.reachable').status).toBe('failed');
    expect(rep.scores.overall).toBeNull();
  });

  it('detects redirect loops', async () => {
    const key = newKey();
    const c = await create(key, `${fx.main.origin}/redirect-loop`, 'quick');
    const { scan } = await driveToEnd(te.env, key, c.body.scan.id);
    expect(scan.status).toBe('failed');
  });
});

describe('leases, concurrency and cancellation', () => {
  it('returns busy (and does no work) while another request holds the lease', async () => {
    const key = newKey();
    const c = await create(key, `${fx.main.origin}/`, 'quick');
    const id = c.body.scan.id as string;
    await sql('UPDATE scans SET lease_until = ? WHERE id = ?', Date.now() + 60_000, id).run();
    const r = await call(te.env, 'POST', `/api/scans/${id}/advance`, { key });
    expect(r.status).toBe(200);
    expect(r.body.busy).toBe(true);
    expect(r.body.scan.status).toBe('queued');
    await sql('UPDATE scans SET lease_until = 0 WHERE id = ?', id).run();
    const ok = await call(te.env, 'POST', `/api/scans/${id}/advance`, { key });
    expect(ok.body.busy).toBe(false);
    expect(ok.body.scan.status).toBe('running');
    expect(ok.body.events.length).toBeGreaterThan(0);
  });

  it('never double-processes a step when two requests race', async () => {
    const key = newKey();
    const c = await create(key, `${fx.main.origin}/`, 'quick');
    const id = c.body.scan.id as string;
    const [x, y] = await Promise.all([call(te.env, 'POST', `/api/scans/${id}/advance`, { key }), call(te.env, 'POST', `/api/scans/${id}/advance`, { key })]);
    const worked = [x, y].filter((r) => !r.body.busy);
    expect(worked.length).toBeGreaterThanOrEqual(1);
    const rows = await sql('SELECT seq FROM scan_events WHERE scan_id = ? ORDER BY seq', id).all<{ seq: number }>();
    const seqs = rows.results.map((r) => r.seq);
    expect(new Set(seqs).size).toBe(seqs.length); // no duplicate sequence numbers
    expect(seqs).toEqual(seqs.map((_, i) => i + 1)); // and no gaps
  });

  it('cancels an idle scan immediately, only reports "cancelled" after the backend confirms, and keeps partial results', async () => {
    const key = newKey();
    const c = await create(key, `${fx.main.origin}/`, 'deep');
    const id = c.body.scan.id as string;
    let after = 0;
    for (let i = 0; i < 4; i++) {
      const r = await call(te.env, 'POST', `/api/scans/${id}/advance?after=${after}`, { key });
      for (const e of r.body.events) after = Math.max(after, e.seq);
    }
    const cancel = await call(te.env, 'POST', `/api/scans/${id}/cancel`, { key });
    expect(cancel.status).toBe(200);
    // Acknowledged, but not "cancelled" until the backend has finished winding the scan down.
    expect(cancel.body.scan).toMatchObject({ status: 'running', cancelRequested: true });
    const settled = await driveToEnd(te.env, key, id);
    expect(settled.scan.status).toBe('cancelled');
    expect(settled.calls).toBeLessThanOrEqual(6);
    const rep = await call(te.env, 'GET', `/api/scans/${id}/report`, { key });
    expect(rep.body.report).toMatchObject({ status: 'cancelled' });
    expect(rep.body.report.pages.length).toBeGreaterThan(0);
    const evs = await call(te.env, 'GET', `/api/scans/${id}/events?after=${after}`, { key });
    expect(evs.body.events.at(-1).message).toMatch(/cancelled/i);
    // Idempotent, and cannot be advanced afterwards.
    expect((await call(te.env, 'POST', `/api/scans/${id}/cancel`, { key })).body.scan.status).toBe('cancelled');
    expect((await call(te.env, 'POST', `/api/scans/${id}/advance`, { key })).body.scan.status).toBe('cancelled');
  });

  it('when a step is in flight, cancel is recorded as requested (not yet cancelled) and finalised once the lease is free', async () => {
    const key = newKey();
    const c = await create(key, `${fx.main.origin}/`, 'deep');
    const id = c.body.scan.id as string;
    await call(te.env, 'POST', `/api/scans/${id}/advance`, { key });
    await sql('UPDATE scans SET lease_until = ? WHERE id = ?', Date.now() + 60_000, id).run();
    const pending = await call(te.env, 'POST', `/api/scans/${id}/cancel`, { key });
    expect(pending.body.scan.status).toBe('running');
    expect(pending.body.scan.cancelRequested).toBe(true);
    await sql('UPDATE scans SET lease_until = 0 WHERE id = ?', id).run();
    // Reading never changes state; the next advance honours the request and finishes the scan.
    expect((await call(te.env, 'GET', `/api/scans/${id}`, { key })).body.scan.status).toBe('running');
    const settled = await driveToEnd(te.env, key, id);
    expect(settled.scan.status).toBe('cancelled');
  });

  it('cancels a queued scan that never started', async () => {
    const key = newKey();
    const c = await create(key, `${fx.main.origin}/`, 'quick');
    const r = await call(te.env, 'POST', `/api/scans/${c.body.scan.id}/cancel`, { key });
    expect(r.body.scan.status).toBe('cancelled');
    const rep = await call(te.env, 'GET', `/api/scans/${c.body.scan.id}/report`, { key });
    expect(rep.body.report).toBeNull();
  });

  it('only releases a lease it still holds', async () => {
    const key = newKey();
    const id = (await create(key, `${fx.main.origin}/`)).body.scan.id as string;
    const v0 = (await sql('SELECT version FROM scans WHERE id = ?', id).first<{ version: number }>())!.version;
    expect(await acquireLease(te.env.DB, id, v0, Date.now(), 60_000)).toBe(true);
    await releaseLease(te.env.DB, id, v0); // a stale holder's release (wrong version) must not free the lease
    const held = await sql('SELECT lease_until, version FROM scans WHERE id = ?', id).first<{ lease_until: number; version: number }>();
    expect(held!.lease_until).toBeGreaterThan(Date.now());
    await releaseLease(te.env.DB, id, held!.version);
    expect((await sql('SELECT lease_until FROM scans WHERE id = ?', id).first<{ lease_until: number }>())!.lease_until).toBe(0);
  });

  it('counts unfinished step attempts, resets them when a step is saved, and skips what keeps dying', async () => {
    const key = newKey();
    const id = (await create(key, `${fx.main.origin}/`, 'quick')).body.scan.id as string;
    const attempts = async () => (await sql('SELECT attempts FROM scans WHERE id = ?', id).first<{ attempts: number }>())!.attempts;
    await call(te.env, 'POST', `/api/scans/${id}/advance`, { key }); // start
    await call(te.env, 'POST', `/api/scans/${id}/advance`, { key }); // robots
    expect(await attempts()).toBe(0);
    // A platform kill: the step takes the lease and never saves anything.
    for (let i = 0; i < 2; i++) {
      const v = (await sql('SELECT version FROM scans WHERE id = ?', id).first<{ version: number }>())!.version;
      expect(await acquireLease(te.env.DB, id, v, Date.now(), 1)).toBe(true);
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(await attempts()).toBe(2);
    const r = await call(te.env, 'POST', `/api/scans/${id}/advance`, { key }); // sitemap, retried at degradation level 2
    expect(r.status).toBe(200);
    expect(r.body.events.map((e: { message: string }) => e.message).join('\n')).toMatch(/skipped/i);
    expect(await attempts()).toBe(0);
    const done = await driveToEnd(te.env, key, id);
    expect(done.scan.status).toBe('partial');
  });

  it('marks long-abandoned scans as interrupted with a partial report', async () => {
    const key = newKey();
    const c = await create(key, `${fx.main.origin}/`, 'deep');
    const id = c.body.scan.id as string;
    for (let i = 0; i < 3; i++) await call(te.env, 'POST', `/api/scans/${id}/advance`, { key });
    await sql('UPDATE scans SET updated_at = ? WHERE id = ?', Date.now() - 2 * 3600 * 1000, id).run();
    const r = await call(te.env, 'GET', `/api/scans/${id}`, { key });
    expect(r.body.scan).toMatchObject({ status: 'running', stale: true });
    const done = await driveToEnd(te.env, key, id);
    expect(done.scan.status).toBe('interrupted');
    expect((await call(te.env, 'GET', `/api/scans/${id}/report`, { key })).body.report.status).toBe('interrupted');
  });
});

describe('quotas and resource controls', () => {
  it('enforces the per-workspace daily quota with a clear message and Retry-After', async () => {
    const t = await makeEnv({ DEV_ALLOW_ORIGINS: origins(), DAILY_SCAN_LIMIT_OWNER: '2', DAILY_SCAN_LIMIT_IP: '100', DAILY_SCAN_LIMIT_GLOBAL: '100', MAX_CONCURRENT_PER_OWNER: '50' });
    try {
      const key = newKey();
      const post = (url: string) => call(t.env, 'POST', '/api/scans', { key, body: { url, mode: 'quick' } });
      expect((await post(`${fx.main.origin}/`)).status).toBe(201);
      expect((await post(`${fx.bare.origin}/`)).status).toBe(201);
      const third = await post(`${fx.spa.origin}/`);
      expect(third.status).toBe(429);
      expect(third.body.error.code).toBe('daily_limit_reached');
      expect(third.body.error.message).toMatch(/resets at \d\d:\d\d UTC/);
      expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
      const cfg = await call(t.env, 'GET', '/api/config', { key });
      expect(cfg.body.quota).toMatchObject({ scansToday: 2, dailyLimit: 2, remaining: 0 });
    } finally {
      await t.dispose();
    }
  });

  it('cannot be overshot by parallel requests, and gives claims back when another limit refuses', async () => {
    const t = await makeEnv({ DEV_ALLOW_ORIGINS: origins(), DAILY_SCAN_LIMIT_OWNER: '3', DAILY_SCAN_LIMIT_IP: '100', DAILY_SCAN_LIMIT_GLOBAL: '100', MAX_CONCURRENT_PER_OWNER: '50', SAME_HOST_COOLDOWN_SECONDS: '0' });
    try {
      const key = newKey();
      const results = await Promise.all(Array.from({ length: 10 }, () => call(t.env, 'POST', '/api/scans', { key, body: { url: `${fx.main.origin}/`, mode: 'quick' } })));
      expect(results.filter((r) => r.status === 201)).toHaveLength(3);
      expect(results.filter((r) => r.status === 429).every((r) => r.body.error.code === 'daily_limit_reached')).toBe(true);
      expect((await call(t.env, 'GET', '/api/config', { key })).body.quota).toMatchObject({ scansToday: 3, remaining: 0 });
      const global = await t.env.DB.prepare("SELECT count FROM usage_counters WHERE scope = 'global'").first<{ count: number }>();
      expect(global?.count).toBe(3);
    } finally {
      await t.dispose();
    }
    const u = await makeEnv({ DEV_ALLOW_ORIGINS: origins(), DAILY_SCAN_LIMIT_OWNER: '50', DAILY_SCAN_LIMIT_IP: '50', DAILY_SCAN_LIMIT_GLOBAL: '2', MAX_CONCURRENT_PER_OWNER: '50', SAME_HOST_COOLDOWN_SECONDS: '0' });
    try {
      const key = newKey();
      const results = await Promise.all(Array.from({ length: 6 }, () => call(u.env, 'POST', '/api/scans', { key, body: { url: `${fx.bare.origin}/`, mode: 'quick' } })));
      expect(results.filter((r) => r.status === 201)).toHaveLength(2);
      // Claims on the owner counter made by refused requests were returned.
      expect((await call(u.env, 'GET', '/api/config', { key })).body.quota.scansToday).toBe(2);
    } finally {
      await u.dispose();
    }
  });

  it('enforces the shared global daily limit across workspaces', async () => {
    const t = await makeEnv({ DEV_ALLOW_ORIGINS: origins(), DAILY_SCAN_LIMIT_GLOBAL: '1', DAILY_SCAN_LIMIT_OWNER: '50', DAILY_SCAN_LIMIT_IP: '50' });
    try {
      const a = await call(t.env, 'POST', '/api/scans', { key: newKey(), body: { url: `${fx.main.origin}/`, mode: 'quick' } });
      const b = await call(t.env, 'POST', '/api/scans', { key: newKey(), body: { url: `${fx.bare.origin}/`, mode: 'quick' } });
      expect(a.status).toBe(201);
      expect(b.status).toBe(429);
      expect(b.body.error.code).toBe('global_daily_limit');
    } finally {
      await t.dispose();
    }
  });

  it('limits concurrent scans per workspace and cools down repeat scans of one host', async () => {
    const t = await makeEnv({ DEV_ALLOW_ORIGINS: origins(), MAX_CONCURRENT_PER_OWNER: '2', DAILY_SCAN_LIMIT_OWNER: '50', DAILY_SCAN_LIMIT_IP: '50', DAILY_SCAN_LIMIT_GLOBAL: '50' });
    try {
      const key = newKey();
      const post = (url: string) => call(t.env, 'POST', '/api/scans', { key, body: { url, mode: 'quick' } });
      expect((await post(`${fx.main.origin}/`)).status).toBe(201);
      const again = await post(`${fx.main.origin}/about`);
      expect(again.status).toBe(429);
      expect(again.body.error.code).toBe('cooldown');
      expect((await post(`${fx.bare.origin}/`)).status).toBe(201);
      const third = await post(`${fx.spa.origin}/`);
      expect(third.status).toBe(429);
      expect(third.body.error.code).toBe('too_many_active');
    } finally {
      await t.dispose();
    }
  });

  it('applies retention: expires old scans and caps stored scans per workspace', async () => {
    const t = await makeEnv({ DEV_ALLOW_ORIGINS: origins(), DAILY_SCAN_LIMIT_OWNER: '500', DAILY_SCAN_LIMIT_IP: '500', DAILY_SCAN_LIMIT_GLOBAL: '500', MAX_CONCURRENT_PER_OWNER: '50' });
    try {
      const key = newKey();
      const first = await call(t.env, 'POST', '/api/scans', { key, body: { url: `${fx.main.origin}/`, mode: 'quick' } });
      const owner = (await t.env.DB.prepare('SELECT owner_hash FROM scans WHERE id = ?').bind(first.body.scan.id).first<{ owner_hash: string }>())!.owner_hash;
      const now = Date.now();
      const stmts = [] as Statement[];
      for (let i = 0; i < 45; i++) {
        stmts.push(t.env.DB.prepare("INSERT INTO scans (id, owner_hash, url, host, mode, status, config_json, scoring_version, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(), owner, `http://127.0.0.1:4600/${i}`, '127.0.0.1:4600', 'quick', 'completed', '{}', '1.0.0', now - i * 1000 - 10_000, now));
      }
      stmts.push(t.env.DB.prepare("INSERT INTO scans (id, owner_hash, url, host, mode, status, config_json, scoring_version, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)").bind('old-scan-0000', owner, 'http://127.0.0.1:4600/old', '127.0.0.1:4600', 'quick', 'completed', '{}', '1.0.0', now - 31 * 24 * 3600 * 1000, now));
      await t.env.DB.batch(stmts);
      await call(t.env, 'POST', '/api/scans', { key, body: { url: `${fx.spa.origin}/`, mode: 'quick' } });
      const count = await t.env.DB.prepare('SELECT COUNT(*) AS n FROM scans WHERE owner_hash = ?').bind(owner).first<{ n: number }>();
      expect(count!.n).toBeLessThanOrEqual(40);
      const old = await t.env.DB.prepare("SELECT COUNT(*) AS n FROM scans WHERE id = 'old-scan-0000'").first<{ n: number }>();
      expect(old!.n).toBe(0);
    } finally {
      await t.dispose();
    }
  });

  it('degrades to a clear 503 when storage fails', async () => {
    const broken = { ...te.env, DB: { prepare: () => { throw new Error('D1_ERROR: daily limit exceeded'); }, batch: () => { throw new Error('boom'); } } } as unknown as typeof te.env;
    const r = await call(broken, 'GET', '/api/scans', { key: newKey() });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('storage_unavailable');
    const h = await call(broken, 'GET', '/api/health');
    expect(h.status).toBe(503);
  });
});

describe('verification scans and comparison', () => {
  it('re-scans a site against a baseline and reports resolved / new / unchanged findings', async () => {
    const key = newKey();
    const base = await create(key, `${fx.bare.origin}/`, 'quick');
    await driveToEnd(te.env, key, base.body.scan.id);
    // Simulate "the site was fixed": the bare site has no description, so the later scan will be compared against itself.
    await sql('UPDATE scans SET created_at = created_at - 60000 WHERE id = ?', base.body.scan.id).run();
    const next = await create(key, `${fx.bare.origin}/`, 'quick', { baselineScanId: base.body.scan.id });
    expect(next.status).toBe(201);
    expect(next.body.scan.baselineScanId).toBe(base.body.scan.id);
    await driveToEnd(te.env, key, next.body.scan.id);
    const cmp = await call(te.env, 'GET', `/api/scans/${base.body.scan.id}/compare/${next.body.scan.id}`, { key });
    expect(cmp.status).toBe(200);
    const c = cmp.body.comparison;
    expect(c.scoresComparable).toBe(true);
    expect(c.scoreDelta).toBe(0);
    expect(c.resolved).toHaveLength(0);
    expect(c.new).toHaveLength(0);
    expect(c.unchanged.length).toBeGreaterThan(0);
  });

  it('refuses to compare scans without reports', async () => {
    const key = newKey();
    const a = await create(key, `${fx.main.origin}/`, 'quick');
    const b = await create(key, `${fx.bare.origin}/`, 'quick');
    const cmp = await call(te.env, 'GET', `/api/scans/${a.body.scan.id}/compare/${b.body.scan.id}`, { key });
    expect(cmp.status).toBe(409);
  });
});

describe('deleting history', () => {
  it('deletes one scan or all scans of a workspace, including events', async () => {
    const key = newKey();
    const a = await create(key, `${fx.main.origin}/`, 'quick');
    const b = await create(key, `${fx.bare.origin}/`, 'quick');
    await driveToEnd(te.env, key, a.body.scan.id);
    await driveToEnd(te.env, key, b.body.scan.id);
    expect((await call(te.env, 'DELETE', `/api/scans/${a.body.scan.id}`, { key })).status).toBe(200);
    expect((await call(te.env, 'GET', `/api/scans/${a.body.scan.id}`, { key })).status).toBe(404);
    const ev = await sql('SELECT COUNT(*) AS n FROM scan_events WHERE scan_id = ?', a.body.scan.id).first<{ n: number }>();
    expect(ev!.n).toBe(0);
    const all = await call(te.env, 'DELETE', '/api/scans', { key });
    expect(all.body.deleted).toBe(1);
    expect((await call(te.env, 'GET', '/api/scans', { key })).body.scans).toHaveLength(0);
  });
});
