import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ScanMode } from '../../shared/constants';
import type { EngineDeps } from '../../worker/engine/context';
import { createCheckpoint, runStep } from '../../worker/engine/engine';
import type { Checkpoint } from '../../worker/engine/types';
import { startAllFixtures, type Fixture, type FixtureKind } from '../fixtures/site-server';
import { realDeps } from '../helpers/run-engine';

let fx: Record<FixtureKind, Fixture>;
let allow: string[];
beforeAll(async () => {
  fx = await startAllFixtures();
  allow = Object.values(fx).map((f) => f.origin);
});
afterAll(async () => {
  await Promise.all(Object.values(fx).map((f) => f.close()));
});

interface Recorded {
  status: number;
  headers: Array<[string, string]>;
  body: ArrayBuffer;
}

const pct = (xs: number[], p: number): number => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] as number;

/** Records every response of a live run so a second run can replay them with zero network wait. */
function recorder(): { deps: EngineDeps; store: Map<string, Recorded> } {
  const store = new Map<string, Recorded>();
  const base = realDeps(allow);
  const deps: EngineDeps = {
    ...base,
    fetch: async (input, init) => {
      const res = await fetch(input, init);
      const key = `${init.method ?? 'GET'} ${input}`;
      if (!store.has(key)) store.set(key, { status: res.status, headers: [...res.headers.entries()], body: await res.clone().arrayBuffer() });
      return res;
    },
  };
  return { deps, store };
}

function replayDeps(store: Map<string, Recorded>): EngineDeps {
  return {
    ...realDeps(allow),
    sleep: async () => undefined,
    fetch: async (input, init) => {
      const r = store.get(`${init.method ?? 'GET'} ${input}`) ?? store.get(`GET ${input}`);
      if (!r) return new Response('missing', { status: 404 });
      const noBody = r.status === 204 || r.status === 304 || (r.status >= 300 && r.status < 400);
      return new Response(init.method === 'HEAD' || noBody ? null : r.body.slice(0), { status: r.status, headers: r.headers });
    },
  };
}

async function drive(mode: ScanMode, url: string, deps: EngineDeps, timed: boolean) {
  let cp = createCheckpoint(`cpu-${mode}`, mode, url, '127.0.0.1');
  const steps: Array<{ task: string; ms: number; kb: number }> = [];
  for (;;) {
    const task = cp.plan[0] ?? 'finalize';
    const t0 = performance.now();
    const r = await runStep(cp, deps);
    const json = JSON.stringify(r.cp);
    cp = JSON.parse(json) as Checkpoint;
    if (timed) steps.push({ task, ms: performance.now() - t0, kb: Math.round(json.length / 1024) });
    if (r.done) break;
  }
  return steps;
}

/**
 * Cloudflare Workers Free allows 10 ms of CPU per invocation and each scan step is one invocation. This benchmark replays
 * recorded fixture responses from memory (no network wait, so wall time is effectively CPU) in Node, which shares V8 with
 * Workers, and records per-step engine + checkpoint (de)serialisation time. It does not prove Workers' limit holds in
 * production; it guards regressions and gives an honest estimate. Results: test-results/cpu-report.json.
 */
describe('CPU cost per scan step (replayed, no network wait)', () => {
  it.each<[ScanMode, FixtureKind]>([
    ['quick', 'main'],
    ['deep', 'main'],
    ['ai', 'main'],
    ['deep', 'big'],
  ])('%s scan of %s stays within a small per-step budget', async (mode, kind) => {
    const url = `${fx[kind].origin}/`;
    const rec = recorder();
    await drive(mode, url, rec.deps, false); // record
    const replay = replayDeps(rec.store);
    await drive(mode, url, replay, false); // JIT warm-up
    const runs = [await drive(mode, url, replay, true), await drive(mode, url, replay, true), await drive(mode, url, replay, true)];
    const steps = runs.reduce((best, r) => (r.reduce((a, s) => a + s.ms, 0) < best.reduce((a, s) => a + s.ms, 0) ? r : best));
    const ms = steps.map((s) => s.ms);
    const summary = {
      mode,
      site: kind,
      steps: steps.length,
      p50_ms: +pct(ms, 50).toFixed(2),
      p95_ms: +pct(ms, 95).toFixed(2),
      max_ms: +Math.max(...ms).toFixed(2),
      maxCheckpointKB: Math.max(...steps.map((s) => s.kb)),
      slowest: [...steps].sort((a, b) => b.ms - a.ms).slice(0, 3).map((s) => `${s.task}:${s.ms.toFixed(1)}ms`),
    };
    mkdirSync('test-results', { recursive: true });
    const file = 'test-results/cpu-report.json';
    let all: Array<{ mode: string; site: string }> = [];
    try {
      all = JSON.parse(readFileSync(file, 'utf8')) as typeof all;
    } catch {
      /* first run */
    }
    writeFileSync(file, JSON.stringify([...all.filter((x) => x.mode !== mode || x.site !== kind), summary], null, 2));
    // Workers Free allows 10 ms per invocation; keep a safety margin against regressions.
    expect(summary.p50_ms).toBeLessThan(5);
    expect(summary.max_ms).toBeLessThan(9);
    expect(summary.maxCheckpointKB).toBeLessThan(400);
  });
});
