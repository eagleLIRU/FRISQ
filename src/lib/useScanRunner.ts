import { useCallback, useEffect, useRef, useState } from 'react';
import type { NextTask } from '../../shared/api';
import type { EventStage, EventStatus, ScanEvent, ScanSummary } from '../../shared/types';
import { isTerminalStatus } from '../../shared/types';
import { api, ApiError } from './api';

/** One line in the live terminal: either a real backend event or a client-side connection notice. */
export interface TermEntry {
  key: string;
  origin: 'server' | 'client';
  ts: number;
  stage: EventStage | 'client';
  status: EventStatus;
  message: string;
  evidence?: Record<string, unknown>;
  seq?: number;
}

export type RunnerPhase = 'loading' | 'running' | 'finished' | 'error' | 'paused';

export interface RunnerState {
  scan: ScanSummary | null;
  entries: TermEntry[];
  next: NextTask | null;
  phase: RunnerPhase;
  error: ApiError | null;
  cancelling: boolean;
  progress: number;
  retrying: { attempt: number; max: number } | null;
  /** True when this page visit saw the scan in progress (so the terminal should stay up until the user opens the report). */
  wasLive: boolean | null;
}

const MAX_RETRIES = 6;
const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });

const toEntry = (e: ScanEvent): TermEntry => ({ key: `s${e.seq}`, origin: 'server', ts: e.ts, stage: e.stage, status: e.status, message: e.message, ...(e.evidence ? { evidence: e.evidence } : {}), seq: e.seq });

/**
 * Drives a scan from the browser: repeatedly asks the backend to run its next bounded step, appends the real events it
 * returns, retries transient failures with backoff, and surfaces cancellation only once the backend confirms it.
 * If the tab closes the scan simply pauses; opening it again resumes from the saved checkpoint.
 */
export function useScanRunner(scanId: string) {
  const [state, setState] = useState<RunnerState>({ scan: null, entries: [], next: null, phase: 'loading', error: null, cancelling: false, progress: 0, retrying: null, wasLive: null });
  const controller = useRef<AbortController | null>(null);
  const seqs = useRef(new Set<number>());
  const lastSeq = useRef(0);
  const clientCounter = useRef(0);
  const runId = useRef(0);
  const cancellingRef = useRef(false);
  const phaseRef = useRef<RunnerPhase>('loading');

  const addEntries = useCallback((incoming: TermEntry[]) => {
    // Dedupe outside the state updater: updaters must be pure (StrictMode runs them twice).
    const fresh = incoming.filter((e) => e.seq === undefined || !seqs.current.has(e.seq));
    if (fresh.length === 0) return;
    fresh.forEach((e) => e.seq !== undefined && seqs.current.add(e.seq));
    setState((s) => ({ ...s, entries: [...s.entries, ...fresh] }));
  }, []);

  const note = useCallback((status: EventStatus, message: string) => {
    addEntries([{ key: `c${++clientCounter.current}`, origin: 'client', ts: Date.now(), stage: 'client', status, message }]);
  }, [addEntries]);

  const applyScan = useCallback((scan: ScanSummary, next: NextTask | null) => {
    setState((s) => ({
      ...s,
      scan,
      next,
      wasLive: s.wasLive ?? !isTerminalStatus(scan.status),
      progress: Math.max(s.progress, isTerminalStatus(scan.status) && scan.status !== 'cancelled' && scan.status !== 'interrupted' ? 1 : scan.progress),
      phase: isTerminalStatus(scan.status) ? 'finished' : s.phase === 'loading' ? 'running' : s.phase,
      cancelling: isTerminalStatus(scan.status) ? false : s.cancelling,
    }));
  }, []);

  const loop = useCallback(async (myRun: number, signal: AbortSignal) => {
    let failures = 0;
    while (!signal.aborted && runId.current === myRun) {
      try {
        const res = await api.advance(scanId, lastSeq.current, signal);
        failures = 0;
        setState((s) => (s.retrying ? { ...s, retrying: null } : s));
        for (const e of res.events) lastSeq.current = Math.max(lastSeq.current, e.seq);
        addEntries(res.events.map(toEntry));
        applyScan(res.scan, res.next);
        if (isTerminalStatus(res.scan.status)) return;
        if (res.busy) await sleep(450, signal);
      } catch (e) {
        if (signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return;
        const err = e instanceof ApiError ? e : new ApiError(0, 'network_error', 'Cannot reach the FRISQ server.');
        if (err.transient || err.status === 0) {
          failures += 1;
          if (failures > MAX_RETRIES) {
            note('error', 'Connection lost. The scan is paused on the server and will continue when you resume.');
            setState((s) => ({ ...s, phase: 'paused', retrying: null }));
            return;
          }
          const wait = Math.min(15_000, 1000 * 2 ** (failures - 1));
          note('warn', `Connection interrupted. Retrying in ${Math.round(wait / 1000)}s (attempt ${failures} of ${MAX_RETRIES})…`);
          setState((s) => ({ ...s, retrying: { attempt: failures, max: MAX_RETRIES } }));
          await sleep(wait, signal);
          continue;
        }
        setState((s) => ({ ...s, phase: 'error', error: err }));
        return;
      }
    }
  }, [scanId, addEntries, applyScan, note]);

  const start = useCallback(async () => {
    controller.current?.abort();
    const ctl = new AbortController();
    controller.current = ctl;
    const myRun = ++runId.current;
    setState((s) => ({ ...s, phase: s.scan ? 'running' : 'loading', error: null }));
    try {
      const first = await api.getScan(scanId, ctl.signal);
      if (ctl.signal.aborted) return;
      const past = await api.events(scanId, lastSeq.current, ctl.signal);
      if (ctl.signal.aborted) return;
      for (const e of past.events) lastSeq.current = Math.max(lastSeq.current, e.seq);
      addEntries(past.events.map(toEntry));
      applyScan(past.scan, first.next);
      if (isTerminalStatus(past.scan.status)) return;
      setState((s) => ({ ...s, phase: 'running' }));
      await loop(myRun, ctl.signal);
    } catch (e) {
      if (ctl.signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return;
      setState((s) => ({ ...s, phase: 'error', error: e instanceof ApiError ? e : new ApiError(0, 'network_error', 'Cannot reach the FRISQ server.') }));
    }
  }, [scanId, addEntries, applyScan, loop]);

  useEffect(() => {
    phaseRef.current = state.phase;
  }, [state.phase]);

  useEffect(() => {
    void start();
    return () => {
      runId.current += 1;
      controller.current?.abort();
    };
  }, [start]);

  const cancel = useCallback(async () => {
    if (cancellingRef.current) return;
    cancellingRef.current = true;
    setState((s) => ({ ...s, cancelling: true }));
    note('warn', 'Cancellation requested. Waiting for the backend to confirm…');
    try {
      const r = await api.cancel(scanId);
      applyScan(r.scan, r.next);
      if (!isTerminalStatus(r.scan.status)) {
        note('info', 'The backend is winding the scan down and saving a partial report. It is cancelled once that finishes.');
        // If the loop had paused (connection lost), restart it so the remaining wind-down steps actually run.
        if (phaseRef.current === 'paused') void start();
      }
    } catch (e) {
      cancellingRef.current = false;
      setState((s) => ({ ...s, cancelling: false }));
      note('error', `Cancellation failed: ${e instanceof ApiError ? e.message : 'unknown error'}. Try again.`);
    }
  }, [scanId, applyScan, note, start]);

  const resume = useCallback(() => {
    note('info', 'Resuming scan…');
    void start();
  }, [note, start]);

  return { state, cancel, resume };
}
