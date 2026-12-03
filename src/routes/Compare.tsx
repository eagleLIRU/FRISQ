import { ArrowLeft } from '../components/win95/icons';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { CompareResponse } from '../../shared/api';
import { Tag } from '../components/Badges';
import { Button } from '../components/Button';
import { ErrorNotice } from '../components/EmptyState';
import { ComparePanel } from '../components/results/ComparePanel';
import { api, ApiError } from '../lib/api';
import { formatDateTime, MODE_LABEL } from '../lib/format';
import { useDocumentTitle } from '../lib/useDocumentTitle';

export default function ComparePage() {
  useDocumentTitle('Compare scans');
  const { a, b } = useParams();
  const [data, setData] = useState<CompareResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!a || !b) return;
    const ctl = new AbortController();
    api
      .compare(a, b, ctl.signal)
      .then(setData)
      .catch((e) => {
        if (!ctl.signal.aborted) setError(e instanceof ApiError ? e : new ApiError(0, 'network_error', 'Cannot reach the FRISQ server.'));
      });
    return () => ctl.abort();
  }, [a, b, attempt]);

  return (
    <div>
      <Link to="/history" className="mb-4 inline-flex min-h-9 items-center gap-1.5 text-sm text-dim hover:text-fg">
        <ArrowLeft className="size-4" aria-hidden /> Back to history
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">Compare scans</h1>
      {data && (
        <p className="mb-5 mt-2 flex flex-wrap items-center gap-2 text-sm text-dim">
          <span className="font-mono text-fg">{data.current.host}</span>
          <Tag>{MODE_LABEL[data.current.mode]}</Tag>
          <span>
            {formatDateTime(data.baseline.createdAt)} → {formatDateTime(data.current.createdAt)}
          </span>
          <Link to={`/scan/${data.baseline.id}`} className="text-accent underline-offset-4 hover:underline">Earlier report</Link>
          <Link to={`/scan/${data.current.id}`} className="text-accent underline-offset-4 hover:underline">Later report</Link>
        </p>
      )}
      {error && (
        <div className="mt-5">
          <ErrorNotice title={error.code === 'no_report' ? 'One of the scans has no report to compare' : 'The comparison could not be loaded'} action={<Button size="sm" onClick={() => { setError(null); setAttempt((n) => n + 1); }}>Try again</Button>}>
            {error.message}
          </ErrorNotice>
        </div>
      )}
      {!data && !error && <div className="skeleton mt-5 h-64 w-full" role="status" aria-label="Loading comparison" />}
      {data && <ComparePanel comparison={data.comparison} baselineLabel="Earlier scan" />}
    </div>
  );
}
