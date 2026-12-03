import type { ScanMode } from '../../shared/constants';
import type { ScanReport, ScanStatus } from '../../shared/types';
import type { EngineDeps } from '../../worker/engine/context';
import { createCheckpoint, runStep } from '../../worker/engine/engine';
import type { Checkpoint, EngineEvent } from '../../worker/engine/types';

export function realDeps(allowOrigins: string[], over: Partial<EngineDeps> = {}): EngineDeps {
  return {
    fetch: (input, init) => fetch(input, init),
    makeResolver: () => async () => {
      throw new Error('DNS should not be queried for allow-listed fixture origins');
    },
    allowOrigins,
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    ...over,
  };
}

export interface RunResult {
  events: EngineEvent[];
  report: ScanReport | null;
  status: ScanStatus | null;
  steps: number;
  cp: Checkpoint;
  progress: number[];
  checkpointBytes: number[];
}

/** Drives a scan to a terminal state exactly like the Worker does: one task per step, checkpoint serialised in between. */
export async function runScan(mode: ScanMode, url: string, deps: EngineDeps, opts: { maxSteps?: number; stopAfter?: number; attempts?: (cp: Checkpoint) => number } = {}): Promise<RunResult> {
  let cp = createCheckpoint('0123abcd-0000-4000-8000-000000000001', mode, url, new URL(url).host);
  const events: EngineEvent[] = [];
  const progress: number[] = [];
  const checkpointBytes: number[] = [];
  let report: ScanReport | null = null;
  let status: ScanStatus | null = null;
  let steps = 0;
  for (; steps < (opts.maxSteps ?? 300); ) {
    const r = await runStep(cp, deps, { attempts: opts.attempts?.(cp) ?? 0 });
    steps++;
    events.push(...r.events);
    progress.push(r.progress);
    const json = JSON.stringify(r.cp);
    checkpointBytes.push(json.length);
    cp = JSON.parse(json) as Checkpoint;
    if (r.done) {
      report = r.report;
      status = r.status;
      break;
    }
    if (opts.stopAfter !== undefined && steps >= opts.stopAfter) break;
  }
  return { events, report, status, steps, cp, progress, checkpointBytes };
}

/** Continues a (possibly stopped) checkpoint through its remaining bounded steps until it reaches a terminal state. */
export async function finishRun(cp: Checkpoint, deps: EngineDeps, maxSteps = 100): Promise<RunResult> {
  const events: EngineEvent[] = [];
  const progress: number[] = [];
  const checkpointBytes: number[] = [];
  let steps = 0;
  let report: ScanReport | null = null;
  let status: ScanStatus | null = null;
  while (steps < maxSteps) {
    const r = await runStep(cp, deps);
    steps++;
    events.push(...r.events);
    progress.push(r.progress);
    const json = JSON.stringify(r.cp);
    checkpointBytes.push(json.length);
    cp = JSON.parse(json) as Checkpoint;
    if (r.done) {
      report = r.report;
      status = r.status;
      break;
    }
  }
  return { events, report, status, steps, cp, progress, checkpointBytes };
}

export const result = (report: ScanReport, id: string) => {
  const r = report.checks.find((c) => c.id === id);
  if (!r) throw new Error(`missing check ${id}`);
  return r;
};
