import { ArrowRight, Ban, CheckCheck, CircleX, Clock, FileSearch, RefreshCcw, Wrench } from '../components/win95/icons';
import { useId, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { ScanReport, ScanSummary } from '../../shared/types';
import { isTerminalStatus } from '../../shared/types';
import { ScanStatusBadge, Tag } from '../components/Badges';
import { Button } from '../components/Button';
import { EmptyState, ErrorNotice } from '../components/EmptyState';
import { ChecksTab } from '../components/results/ChecksTab';
import { ComparePane } from '../components/results/ComparePane';
import { FindingsTab, isEligible } from '../components/results/FindingsTab';
import { Overview } from '../components/results/Overview';
import { PagesTab } from '../components/results/PagesTab';
import { RunLogTab } from '../components/results/RunLogTab';
import { TabPanel, Tabs, type TabDef } from '../components/Tabs';
import { Terminal, TerminalLegend } from '../components/Terminal';
import { api, ApiError } from '../lib/api';
import { useConfig } from '../lib/config';
import { formatDateTime, formatDuration, hostOfUrl, MODE_LABEL, plural } from '../lib/format';
import { useSelection } from '../lib/selection';
import { useToast } from '../lib/toast';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { useReport } from '../lib/useReport';
import { useScanRunner } from '../lib/useScanRunner';

type TabId = 'overview' | 'findings' | 'pages' | 'checks' | 'log' | 'compare';

function ScanHeader({ scan, report }: { scan: ScanSummary; report?: ScanReport | null }) {
  return (
    <header className="mb-5">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="min-w-0 truncate text-2xl font-semibold tracking-tight sm:text-[1.7rem]">{hostOfUrl(scan.url)}</h1>
        <ScanStatusBadge status={scan.status} />
        <Tag>{MODE_LABEL[scan.mode]}</Tag>
        {scan.baselineScanId && <Tag>verification scan</Tag>}
      </div>
      <p className="mt-1 break-all font-mono text-[12.5px] text-faint">{scan.url}</p>
      {report && (
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-dim">
          <span>{formatDateTime(report.completedAt)}</span>
          <span>{formatDuration(report.durationMs)} active</span>
          <span>{plural(report.scope.pagesExamined, 'page')} examined</span>
          <span>scoring v{report.scoringVersion}</span>
        </p>
      )}
    </header>
  );
}

const countBadge = (n: number) => <span className="rounded-tag bg-raised px-1.5 py-0.5 font-mono text-[11px] text-dim">{n}</span>;

function ResultsWorkspace({ scan, report }: { scan: ScanSummary; report: ScanReport }) {
  const navigate = useNavigate();
  const toast = useToast();
  const { refresh } = useConfig();
  const [params, setParams] = useSearchParams();
  const sel = useSelection(scan.id);
  const [verifying, setVerifying] = useState(false);
  const pid = useId();

  const eligibleIds = report.findings.filter(isEligible).map((f) => f.id);
  const tabs: TabDef<TabId>[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'findings', label: 'Findings', badge: countBadge(report.findings.length) },
    { id: 'pages', label: 'Pages', badge: countBadge(report.pages.length) },
    { id: 'checks', label: 'All checks', badge: countBadge(report.checks.length) },
    ...(scan.baselineScanId ? [{ id: 'compare' as const, label: 'Compare' }] : []),
    { id: 'log', label: 'Run log' },
  ];
  const requested = params.get('tab');
  const tab: TabId = (tabs.find((t) => t.id === requested)?.id ?? 'overview') as TabId;
  const setTab = (id: TabId) => setParams(id === 'overview' ? {} : { tab: id }, { replace: true });

  const openStudio = (ids?: string[]) => {
    if (ids) sel.set(ids);
    else if (sel.selected.length === 0) sel.set(eligibleIds);
    navigate(`/scan/${scan.id}/fix`);
  };

  const verify = async () => {
    setVerifying(true);
    try {
      const { scan: next } = await api.createScan({ url: scan.url, mode: scan.mode, baselineScanId: scan.id });
      void refresh();
      navigate(`/scan/${next.id}`);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Could not start the verification scan.', 'error');
      setVerifying(false);
    }
  };

  return (
    <div>
      <ScanHeader scan={scan} report={report} />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Button variant="primary" icon={<Wrench className="size-4" aria-hidden />} onClick={() => openStudio()} disabled={report.findings.length === 0}>
          Open AI Fix Studio{sel.selected.length > 0 ? ` (${sel.selected.length})` : ''}
        </Button>
        <Button icon={<RefreshCcw className="size-4" aria-hidden />} onClick={verify} loading={verifying}>
          Verify with a re-scan
        </Button>
        <p className="text-[13px] text-faint">After fixing, re-scan to confirm each issue is resolved.</p>
      </div>

      <Tabs tabs={tabs} value={tab} onChange={setTab} idPrefix={pid} label="Report sections" />
      <TabPanel idPrefix={pid} id="overview" active={tab === 'overview'}>
        <Overview report={report} selected={sel.selected} onToggle={sel.toggle} onOpenFindings={() => setTab('findings')} />
      </TabPanel>
      <TabPanel idPrefix={pid} id="findings" active={tab === 'findings'}>
        <FindingsTab findings={report.findings} selected={sel.selected} onToggle={sel.toggle} onSet={sel.set} onClear={sel.clear} onOpenStudio={openStudio} />
      </TabPanel>
      <TabPanel idPrefix={pid} id="pages" active={tab === 'pages'}>
        <PagesTab pages={report.pages} />
      </TabPanel>
      <TabPanel idPrefix={pid} id="checks" active={tab === 'checks'}>
        <ChecksTab checks={report.checks} />
      </TabPanel>
      <TabPanel idPrefix={pid} id="compare" active={tab === 'compare'}>
        {scan.baselineScanId && <ComparePane baselineId={scan.baselineScanId} currentId={scan.id} baselineLabel="Previous scan" />}
      </TabPanel>
      <TabPanel idPrefix={pid} id="log" active={tab === 'log'}>
        <RunLogTab scanId={scan.id} mode={scan.mode} />
      </TabPanel>
    </div>
  );
}

const SKELETON = (
  <div className="space-y-4" role="status" aria-label="Loading">
    <div className="skeleton h-10 w-72" />
    <div className="skeleton h-48 w-full" />
    <div className="skeleton h-40 w-full" />
  </div>
);

/** Loads the saved report for a finished scan and shows the results workspace (or an honest "no report" state). */
function ReportScreen({ scan }: { scan: ScanSummary }) {
  const { loading, report, error, retry } = useReport(scan.id, true);
  if (loading) return SKELETON;
  if (error) {
    return (
      <ErrorNotice title="The report could not be loaded" action={<Button size="sm" onClick={retry}>Try again</Button>}>
        {error.message}
      </ErrorNotice>
    );
  }
  if (!report) {
    return (
      <div>
        <ScanHeader scan={scan} />
        <div className="panel">
          <EmptyState icon={<FileSearch className="size-5" aria-hidden />} title="No report was saved for this scan" action={<Link to="/?view=website" className="text-sm text-accent underline-offset-4 hover:underline">Start a new scan</Link>}>
            {scan.status === 'cancelled' || scan.status === 'interrupted' ? 'The scan stopped before any page was fetched, so there is nothing to report.' : 'The scan did not produce a report.'}
            {scan.error ? ` ${scan.error}` : ''}
          </EmptyState>
        </div>
      </div>
    );
  }
  return <ResultsWorkspace scan={scan} report={report} />;
}

function CompletionBanner({ scan, onOpenReport }: { scan: ScanSummary; onOpenReport: () => void }) {
  const title = {
    completed: 'Audit completed',
    partial: 'Audit finished with limits reached (partial report)',
    failed: 'Audit failed',
    cancelled: 'Scan cancelled (confirmed by the backend)',
    interrupted: 'Scan interrupted',
    queued: '',
    running: '',
  }[scan.status];
  return (
    <div className="mb-4 flex flex-wrap items-center gap-4 rounded-panel border border-line-strong bg-panel p-4" role="status" aria-live="polite" data-testid="completion-banner">
      {scan.status === 'completed' && <CheckCheck className="size-6 text-ok" aria-hidden />}
      {scan.status === 'partial' && <Clock className="size-6 text-warn" aria-hidden />}
      {scan.status === 'failed' && <CircleX className="size-6 text-bad" aria-hidden />}
      {(scan.status === 'cancelled' || scan.status === 'interrupted') && <Ban className="size-6 text-dim" aria-hidden />}
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{title}</p>
        <p className="text-sm text-dim">
          {scan.overallScore !== null ? `Overall score ${scan.overallScore}/100.` : scan.status === 'cancelled' ? 'A partial report was saved if any page had been fetched.' : 'No overall score: not enough evidence.'}
          {scan.error ? ` ${scan.error}` : ''}
        </p>
      </div>
      <Button variant="primary" onClick={onOpenReport} icon={<ArrowRight className="size-4" aria-hidden />} autoFocus>
        View report
      </Button>
    </div>
  );
}

function ScanScreen({ id }: { id: string }) {
  const { state, cancel, resume } = useScanRunner(id);
  const [reportRequested, setReportRequested] = useState(false);
  const scan = state.scan;
  useDocumentTitle(scan ? hostOfUrl(scan.url) : 'Scan');

  if (state.phase === 'error') {
    return (
      <ErrorNotice title={state.error?.status === 404 ? 'Scan not found' : 'This scan could not be loaded'} action={<Link to="/" className="text-sm text-accent underline-offset-4 hover:underline">Back to the dashboard</Link>}>
        {state.error?.message}
      </ErrorNotice>
    );
  }
  if (!scan) return SKELETON;

  const finished = isTerminalStatus(scan.status);
  // Opening an already-finished scan goes straight to its report; watching a live one keeps the terminal until asked.
  if (finished && (reportRequested || state.wasLive === false)) return <ReportScreen scan={scan} />;

  return (
    <div>
      <ScanHeader scan={scan} />
      {finished && <CompletionBanner scan={scan} onOpenReport={() => setReportRequested(true)} />}
      <Terminal
        entries={state.entries}
        running={!finished && state.phase !== 'paused'}
        next={state.next}
        progress={state.progress}
        stagesFor={scan.mode}
        finished={finished}
        cancelling={state.cancelling}
        paused={state.phase === 'paused'}
        retrying={state.retrying}
        onCancel={cancel}
        onResume={resume}
      />
      <div className="mt-3">
        <TerminalLegend />
      </div>
    </div>
  );
}

export default function ScanPage() {
  const { id } = useParams();
  if (!id) return null;
  return <ScanScreen key={id} id={id} />;
}
