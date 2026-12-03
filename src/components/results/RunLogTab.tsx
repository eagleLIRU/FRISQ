import { useEffect, useState } from 'react';
import type { ScanMode } from '../../../shared/constants';
import { api, ApiError } from '../../lib/api';
import type { TermEntry } from '../../lib/useScanRunner';
import { ErrorNotice } from '../EmptyState';
import { Terminal } from '../Terminal';

/** Replays the saved events of a finished scan in the terminal component (read-only). */
export function RunLogTab({ scanId, mode }: { scanId: string; mode: ScanMode }) {
  const [entries, setEntries] = useState<TermEntry[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    api
      .events(scanId, 0, ctl.signal)
      .then((r) =>
        setEntries(r.events.map((e) => ({ key: `s${e.seq}`, origin: 'server' as const, ts: e.ts, stage: e.stage, status: e.status, message: e.message, ...(e.evidence ? { evidence: e.evidence } : {}), seq: e.seq }))),
      )
      .catch((e) => {
        if (!ctl.signal.aborted) setError(e instanceof ApiError ? e : new ApiError(0, 'network_error', 'Cannot reach the FRISQ server.'));
      });
    return () => ctl.abort();
  }, [scanId]);

  if (error) return <ErrorNotice title="The run log could not be loaded">{error.message}</ErrorNotice>;
  if (!entries) return <div className="skeleton h-72 w-full" role="status" aria-label="Loading run log" />;
  return <Terminal entries={entries} running={false} next={null} progress={1} finished stagesFor={mode} heightClass="h-[min(60vh,560px)]" />;
}
