import { describe, expect, it } from 'vitest';
import { HTTP_LIMITS, STEP_LIMITS } from '../../shared/constants';
import { makeStepCtx, parseCap, pool, type EngineDeps } from '../../worker/engine/context';
import { createCheckpoint } from '../../worker/engine/engine';

function deps(clock: { t: number }, tick = 0): EngineDeps {
  return {
    fetch: () => Promise.reject(new Error('no network in this test')),
    makeResolver: () => () => Promise.reject(new Error('no DNS in this test')),
    allowOrigins: [],
    now: () => (clock.t += tick),
    sleep: () => Promise.resolve(),
  };
}

const cp = () => createCheckpoint('0123abcd-0000-4000-8000-000000000002', 'deep', 'https://example.com/', 'example.com');

describe('degraded-step helpers', () => {
  it('uses the full parse cap normally and the light cap while a step is being retried', () => {
    const clock = { t: 0 };
    expect(parseCap(makeStepCtx(cp(), deps(clock)))).toBe(HTTP_LIMITS.maxParseBytes);
    expect(parseCap(makeStepCtx(cp(), deps(clock), 1))).toBe(HTTP_LIMITS.lightParseBytes);
    expect(HTTP_LIMITS.lightParseBytes).toBeLessThan(HTTP_LIMITS.maxParseBytes);
  });

  it('stops starting new work once the step deadline has passed and reports the rest as not started', async () => {
    const clock = { t: 1_000 };
    const c = makeStepCtx(cp(), deps(clock));
    const started: number[] = [];
    const out = await pool(c, [1, 2, 3, 4, 5, 6], 1, async (n) => {
      started.push(n);
      clock.t += STEP_LIMITS.maxStepWallMs / 2 + 1; // each item takes just over half of the step's wall-clock budget
      return n * 10;
    });
    expect(started).toEqual([1, 2]);
    expect(out).toEqual([10, 20, undefined, undefined, undefined, undefined]);
  });

  it('runs every item when the deadline is not reached', async () => {
    const c = makeStepCtx(cp(), deps({ t: 0 }));
    expect(await pool(c, [1, 2, 3], 2, async (n) => n)).toEqual([1, 2, 3]);
  });

  it('keeps the lease comfortably longer than a step can run', () => {
    expect(STEP_LIMITS.leaseMs).toBeGreaterThan(STEP_LIMITS.maxStepWallMs + 2 * HTTP_LIMITS.timeoutMs);
  });
});
