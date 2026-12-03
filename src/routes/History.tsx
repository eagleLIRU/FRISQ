import { GitCompareArrows, History as HistoryIcon, Lock, RefreshCcw, Search, Trash2 } from '../components/win95/icons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { SCAN_MODES, type ScanMode } from '../../shared/constants';
import type { ScanStatus, ScanSummary } from '../../shared/types';
import { ScanStatusBadge, Tag } from '../components/Badges';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/Dialog';
import { EmptyState, ErrorNotice } from '../components/EmptyState';
import { ScoreChip } from '../components/Score';
import { api, ApiError } from '../lib/api';
import { useConfig } from '../lib/config';
import { formatDateTime, MODE_SHORT, STATUS_LABEL, timeAgo } from '../lib/format';
import { useToast } from '../lib/toast';
import { useDocumentTitle } from '../lib/useDocumentTitle';

const HAS_REPORT: ScanStatus[] = ['completed', 'partial', 'cancelled', 'interrupted', 'failed'];

export default function HistoryPage() {
  useDocumentTitle('History');
  const navigate = useNavigate();
  const toast = useToast();
  const { refresh } = useConfig();
  const [scans, setScans] = useState<ScanSummary[] | null>(null);
  const [meta, setMeta] = useState({ retentionDays: 30, maxScans: 40 });
  const [error, setError] = useState<ApiError | null>(null);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<ScanMode | 'all'>('all');
  const [status, setStatus] = useState<ScanStatus | 'all'>('all');
  const [picked, setPicked] = useState<string[]>([]);
  const [toDelete, setToDelete] = useState<ScanSummary | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const r = await api.listScans(signal);
      setScans(r.scans);
      setMeta({ retentionDays: r.retentionDays, maxScans: r.maxScans });
      setError(null);
    } catch (e) {
      if (signal?.aborted) return;
      setError(e instanceof ApiError ? e : new ApiError(0, 'network_error', 'Cannot reach the FRISQ server.'));
    }
  }, []);

  useEffect(() => {
    const ctl = new AbortController();
    api
      .listScans(ctl.signal)
      .then((r) => {
        setScans(r.scans);
        setMeta({ retentionDays: r.retentionDays, maxScans: r.maxScans });
        setError(null);
      })
      .catch((e) => {
        if (ctl.signal.aborted) return;
        setError(e instanceof ApiError ? e : new ApiError(0, 'network_error', 'Cannot reach the FRISQ server.'));
      });
    return () => ctl.abort();
  }, []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (scans ?? []).filter((s) => (mode === 'all' || s.mode === mode) && (status === 'all' || s.status === status) && (q === '' || s.url.toLowerCase().includes(q)));
  }, [scans, query, mode, status]);

  const pickedScans = (scans ?? []).filter((s) => picked.includes(s.id));
  const comparable =
    pickedScans.length === 2 &&
    pickedScans[0]!.host === pickedScans[1]!.host &&
    pickedScans[0]!.mode === pickedScans[1]!.mode &&
    pickedScans.every((s) => s.status === 'completed' || s.status === 'partial');
  const compareHint =
    pickedScans.length !== 2 ? 'Select two finished scans of the same site and mode to compare them.' : comparable ? '' : 'Comparison needs two finished scans of the same site and the same mode.';

  const rescan = async (s: ScanSummary) => {
    setBusy(s.id);
    try {
      const { scan } = await api.createScan({ url: s.url, mode: s.mode, baselineScanId: s.id });
      void refresh();
      navigate(`/scan/${scan.id}`);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Could not start the scan.', 'error');
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!toDelete) return;
    setBusy(toDelete.id);
    try {
      await api.deleteScan(toDelete.id);
      toast('Scan deleted.', 'success');
      setPicked((p) => p.filter((x) => x !== toDelete.id));
      setToDelete(null);
      await load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Could not delete the scan.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const openCompare = () => {
    const [a, b] = [...pickedScans].sort((x, y) => x.createdAt - y.createdAt);
    if (a && b) navigate(`/compare/${a.id}/${b.id}`);
  };
  const control = 'min-h-10 rounded-ctl border border-line-strong bg-sunken px-3 text-sm text-fg focus:border-accent focus:outline-none';

  return (
    <div>
      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight">Scan history</h1>
        <p className="mt-1 flex max-w-3xl items-start gap-2 text-[14px] text-dim">
          <Lock className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden />
          <span>
            Private to this browser&apos;s workspace key (not an account, no cross-device sync unless you copy the key in Settings). Scans are kept for {meta.retentionDays} days, up to {meta.maxScans} per workspace.
          </span>
        </p>
      </header>

      {error && <ErrorNotice title="History could not be loaded" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{error.message}</ErrorNotice>}
      {!error && scans === null && (
        <div className="space-y-2" role="status" aria-label="Loading history">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-16 w-full" />
          ))}
        </div>
      )}

      {scans && scans.length === 0 && (
        <div className="panel">
          <EmptyState icon={<HistoryIcon className="size-5" aria-hidden />} title="No scans yet" action={<Link to="/?view=website" className="text-sm text-accent underline-offset-4 hover:underline">Run your first scan</Link>}>
            Finished reports appear here so you can reopen them, re-scan, and compare results over time.
          </EmptyState>
        </div>
      )}

      {scans && scans.length > 0 && (
        <>
          
    <div className="mb-3 flex flex-wrap gap-2" aria-label="History overview">
      <Button size="sm"
        onClick={()=>{setStatus('all');setMode('all');setQuery('');}}>
        All ({scans.length})
      </Button>
      {(Object.keys(STATUS_LABEL) as ScanStatus[]).map(s=>
        <Button key={s} size="sm"
          onClick={()=>{setStatus(s);setMode('all');setQuery('');}}>
          {STATUS_LABEL[s]} ({scans.filter(x=>x.status===s).length})
        </Button>
      )}
    </div>
    <div className="panel mb-4 flex flex-wrap items-center gap-2 p-3">
    
            <div className="relative min-w-[12rem] flex-1">
              <label htmlFor="hist-q" className="sr-only">Search scans</label>
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
              <input id="hist-q" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by URL" className={`${control} w-full pl-9`} />
            </div>
            <label className="sr-only" htmlFor="hist-mode">Mode</label>
            <select id="hist-mode" value={mode} onChange={(e) => setMode(e.target.value as ScanMode | 'all')} className={control}>
              <option value="all">All modes</option>
              {SCAN_MODES.map((m) => <option key={m} value={m}>{MODE_SHORT[m]}</option>)}
            </select>
            <label className="sr-only" htmlFor="hist-status">Status</label>
            <select id="hist-status" value={status} onChange={(e) => setStatus(e.target.value as ScanStatus | 'all')} className={control}>
              <option value="all">All statuses</option>
              {(Object.keys(STATUS_LABEL) as ScanStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </div>

          <div className="mb-3 flex flex-wrap items-center gap-3">
            <Button size="sm" variant="secondary" icon={<GitCompareArrows className="size-4" aria-hidden />} disabled={!comparable} onClick={openCompare}>
              Compare selected
            </Button>
            <p className="text-[13px] text-faint" aria-live="polite">{compareHint}</p>
          </div>

          <div className="panel overflow-hidden">
            {visible.length === 0 ? (
              <p className="p-6 text-center text-sm text-dim">No scans match your filters.</p>
            ) : (
              <ul className="divide-y divide-line" aria-label="Scans">
                {visible.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-scan-id={s.id}>
                    <input
                      type="checkbox"
                      checked={picked.includes(s.id)}
                      onChange={() => setPicked((p) => (p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p.slice(-1), s.id]))}
                      aria-label={`Select ${s.host} ${MODE_SHORT[s.mode]} scan from ${formatDateTime(s.createdAt)} for comparison`}
                      className="size-4 shrink-0 accent-[var(--color-accent)]"
                    />
                    <ScoreChip score={s.overallScore} />
                    <Link to={`/scan/${s.id}`} className="min-w-0 flex-1 basis-56 rounded-ctl hover:text-accent">
                      <span className="block truncate text-sm font-medium">{s.host}</span>
                      <span className="block truncate text-xs text-faint" title={s.url}>{s.url}</span>
                    </Link>
                    <div className="flex flex-wrap items-center gap-2">
                      <Tag>{MODE_SHORT[s.mode]}</Tag>
                      <ScanStatusBadge status={s.status} stale={s.stale} />
                      {s.baselineScanId && <Tag>verification</Tag>}
                    </div>
                    <span className="w-24 text-right text-xs text-faint" title={formatDateTime(s.createdAt)}>{timeAgo(s.createdAt)}</span>
                    <div className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" onClick={() => void rescan(s)} loading={busy === s.id} disabled={!HAS_REPORT.includes(s.status)} icon={<RefreshCcw className="size-3.5" aria-hidden />} aria-label={`Re-scan ${s.host}`}>
                        Re-scan
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setToDelete(s)} icon={<Trash2 className="size-3.5" aria-hidden />} aria-label={`Delete scan of ${s.host}`} className="hover:text-bad" />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      <ConfirmDialog open={toDelete !== null} title="Delete this scan?" confirmLabel="Delete scan" tone="danger" busy={busy !== null && toDelete !== null} onConfirm={() => void remove()} onCancel={() => setToDelete(null)}>
        {toDelete && <p>The report and run log for <span className="font-mono text-fg">{toDelete.host}</span> ({MODE_SHORT[toDelete.mode]}, {formatDateTime(toDelete.createdAt)}) will be removed permanently.</p>}
      </ConfirmDialog>
    </div>
  );
}
