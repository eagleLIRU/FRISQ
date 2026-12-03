import { useCallback, useEffect, useState } from 'react';
import type { ScanReport, ScanSummary } from '../../shared/types';
import { api, ApiError } from './api';

export interface ReportState {
  status: 'idle' | 'ready' | 'error';
  scan: ScanSummary | null;
  report: ScanReport | null;
  error: ApiError | null;
}

/** Loads the saved report for a finished scan. `loading` is derived: enabled but not yet ready/error. */
export function useReport(scanId: string, enabled: boolean) {
  const [state, setState] = useState<ReportState>({ status: 'idle', scan: null, report: null, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const ctl = new AbortController();
    api
      .report(scanId, ctl.signal)
      .then((r) => setState({ status: 'ready', scan: r.scan, report: r.report, error: null }))
      .catch((e) => {
        if (ctl.signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return;
        setState({ status: 'error', scan: null, report: null, error: e instanceof ApiError ? e : new ApiError(0, 'network_error', 'Cannot reach the FRISQ server.') });
      });
    return () => ctl.abort();
  }, [scanId, enabled, attempt]);

  const retry = useCallback(() => {
    setState({ status: 'idle', scan: null, report: null, error: null });
    setAttempt((a) => a + 1);
  }, []);

  return { ...state, loading: enabled && state.status === 'idle', retry };
}
