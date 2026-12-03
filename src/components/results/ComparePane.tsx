import { useEffect, useState } from 'react';
import type { CompareResponse } from '../../../shared/api';
import { api, ApiError } from '../../lib/api';
import { ErrorNotice } from '../EmptyState';
import { ComparePanel } from './ComparePanel';

/** Fetches and shows the comparison between a baseline scan and a later scan. */
export function ComparePane({ baselineId, currentId, baselineLabel }: { baselineId: string; currentId: string; baselineLabel?: string }) {
  const [data, setData] = useState<CompareResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    api
      .compare(baselineId, currentId, ctl.signal)
      .then(setData)
      .catch((e) => {
        if (!ctl.signal.aborted) setError(e instanceof ApiError ? e : new ApiError(0, 'network_error', 'Cannot reach the FRISQ server.'));
      });
    return () => ctl.abort();
  }, [baselineId, currentId]);

  if (error) {
    return (
      <ErrorNotice title={error.code === 'no_report' ? 'One of the scans has no report to compare' : 'The comparison could not be loaded'}>
        {error.message}
      </ErrorNotice>
    );
  }
  if (!data) return <div className="skeleton h-56 w-full" role="status" aria-label="Loading comparison" />;
  return <ComparePanel comparison={data.comparison} {...(baselineLabel ? { baselineLabel } : {})} />;
}
