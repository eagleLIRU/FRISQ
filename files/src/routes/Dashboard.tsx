import { ArrowRight, BrainCircuit, CircleCheck, History as HistoryIcon, Radar, Zap, TriangleAlert } from '../components/win95/icons';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { MODE_LIMITS, SCAN_MODES, type ScanMode } from '../../shared/constants';
import type { ScanSummary } from '../../shared/types';
import { validateTargetUrl } from '../../worker/security/url';
import { Button } from '../components/Button';
import { ScanStatusBadge } from '../components/Badges';
import { EmptyState } from '../components/EmptyState';
import { ScoreChip } from '../components/Score';
import { api, ApiError } from '../lib/api';
import { useConfig } from '../lib/config';
import { MODE_SHORT, timeAgo } from '../lib/format';
import { useToast } from '../lib/toast';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { PanelTitle } from '../components/win95/TypedHeading';
import { localApi, type ToolInfo, type LocalJob } from '../lib/localApi';
import { PixelIcon, type IconName } from '../components/win95/PixelIcon';

interface ModeInfo {
  icon: ReactNode;
  title: string;
  blurb: string;
  meta: string;
}

const MODE_INFO: Record<ScanMode, ModeInfo> = {
  quick: {
    icon: <Zap className="size-5" aria-hidden />,
    title: 'Quick Scan',
    blurb: 'Availability, HTTPS, redirects, metadata, sitemap and basic structure.',
    meta: `1 page · ~10 s`,
  },
  deep: {
    icon: <Radar className="size-5" aria-hidden />,
    title: 'Deep Scan',
    blurb: 'Linked pages, broken links, duplicates, accessibility and security headers.',
    meta: `up to ${MODE_LIMITS.deep.maxPages} pages · depth ${MODE_LIMITS.deep.maxDepth}`,
  },
  ai: {
    icon: <BrainCircuit className="size-5" aria-hidden />,
    title: 'AI Visibility Scan',
    blurb: 'Crawler access, rendered content, semantic structure, entities and llms.txt.',
    meta: `up to ${MODE_LIMITS.ai.maxPages} pages · AI crawlers`,
  },
};

const LAST_KEY = 'webdoc.lastScan.v1';

function loadLast(): { url: string; mode: ScanMode } {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}') as { url?: string; mode?: string };
    return { url: typeof raw.url === 'string' ? raw.url : '', mode: SCAN_MODES.includes(raw.mode as ScanMode) ? (raw.mode as ScanMode) : 'quick' };
  } catch {
    return { url: '', mode: 'quick' };
  }
}

function ModeCard({ mode, selected, onSelect }: { mode: ScanMode; selected: boolean; onSelect: () => void }) {
  const info = MODE_INFO[mode];
  const id = useId();
  return (
    <label
      className={`w95-option ${selected ? 'is-selected' : ''}`}
    >
      <input type="radio" name="scan-mode" value={mode} checked={selected} onChange={onSelect} aria-labelledby={`${id}-t`} aria-describedby={`${id}-d ${id}-m`} className="sr-only" />
      <div className="flex items-start justify-between gap-2">
        <span className="w95-sunk grid size-10 place-items-center">{info.icon}</span>
        <CircleCheck className={`size-5 ${selected ? 'opacity-100' : 'opacity-0'}`} aria-hidden />
      </div>
      <div>
        <p id={`${id}-t`} className="text-lg font-extrabold text-accent">{info.title}</p>
        <p id={`${id}-d`} className="mt-1 text-[13px] leading-snug text-dim">{info.blurb}</p>
      </div>
      <p id={`${id}-m`} className="mt-auto font-mono text-xs text-faint">{info.meta}</p>
    </label>
  );
}

function RecentScans() {
  const [scans, setScans] = useState<ScanSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    api
      .listScans(ctl.signal)
      .then((r) => setScans(r.scans.slice(0, 3)))
      .catch((e) => {
        if (!(e instanceof DOMException)) setFailed(true);
      });
    return () => ctl.abort();
  }, []);
  return (
    <section className="panel" aria-labelledby="recent-h">
      <PanelTitle
        id="recent-h"
        right={
          <Link to="/history" className="inline-flex items-center gap-1 text-xs font-normal text-white underline">
            History <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        }
      >
        Recent scans
      </PanelTitle>
      {scans === null && !failed && (
        <div className="space-y-2 p-4" role="status" aria-label="Loading recent scans">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-11 w-full" />
          ))}
        </div>
      )}
      {failed && <p className="p-4 text-sm text-dim">Recent scans could not be loaded right now.</p>}
      {scans?.length === 0 && (
        <EmptyState icon={<HistoryIcon className="size-5" aria-hidden />} title="No scans yet">
          Your first report will show up here. History stays private to this browser.
        </EmptyState>
      )}
      {scans && scans.length > 0 && (
        <ul className="divide-y divide-line">
          {scans.map((s) => (
            <li key={s.id}>
              <Link to={`/scan/${s.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-[#dcdcf0]">
                <ScoreChip score={s.overallScore} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{s.host}</span>
                  <span className="block truncate text-xs text-faint">
                    {MODE_SHORT[s.mode]} · {timeAgo(s.createdAt)}
                  </span>
                </span>
                <ScanStatusBadge status={s.status} stale={s.stale} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function BudgetCard() {
  const { config } = useConfig();
  if (!config) return <div className="skeleton h-36 w-full" aria-hidden />;
  const q = config.quota;
  const used = Math.min(1, q.scansToday / Math.max(1, q.dailyLimit));
  return (
    <section className="panel" aria-labelledby="budget-h">
      <PanelTitle id="budget-h">Free-tier budget</PanelTitle>
      <div className="p-4">
      <p className="text-sm text-dim">
        <span className="font-mono text-base text-fg tabular">{q.remaining}</span> of {q.dailyLimit} scans left today.
      </p>
      <div className="w95-progress is-thin mt-3" role="presentation">
        <div className={`w95-bar ${q.remaining === 0 ? 'is-bad' : used > 0.7 ? 'is-warn' : ''}`} style={{ width: `${used * 100}%` }} />
      </div>
      <p className="mt-3 text-xs leading-relaxed text-faint">
        FRISQ runs on Cloudflare&apos;s free plan, so scans are capped to stay within its quotas. Counters reset at 00:00 UTC.
      </p>
      </div>
    </section>
  );
}

function WebsiteScanPage() {
  useDocumentTitle('');
  const navigate = useNavigate();
  const toast = useToast();
  const { config, error: configError, refresh } = useConfig();
  // Client-side validation needs the server's dev allow-list; wait for it (or for the load to fail) before submitting.
  const configPending = config === null && configError === null;
  const [params] = useSearchParams();
  const [last] = useState(loadLast);
  const [url, setUrl] = useState(params.get('url') ?? last.url);
  const qMode = params.get('mode');
  const [mode, setMode] = useState<ScanMode>(SCAN_MODES.includes(qMode as ScanMode) ? (qMode as ScanMode) : last.mode);
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const clientError = useMemo(() => {
    if (url.trim() === '') return touched ? 'Enter a website URL to scan.' : null;
    const v = validateTargetUrl(url, { allowOrigins: config?.devAllowOrigins ?? [] });
    return v.ok ? null : v.message;
  }, [url, touched, config]);
  const error = serverError ?? clientError;
  const noBudget = config !== null && config.quota.remaining === 0;

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (configPending) return;
    setTouched(true);
    setServerError(null);
    const v = validateTargetUrl(url, { allowOrigins: config?.devAllowOrigins ?? [] });
    if (!v.ok) {
      inputRef.current?.focus();
      return;
    }
    setSubmitting(true);
    try {
      const { scan } = await api.createScan({ url: v.normalized, mode });
      try {
        localStorage.setItem(LAST_KEY, JSON.stringify({ url: v.normalized, mode }));
      } catch {
        /* optional convenience */
      }
      void refresh();
      navigate(`/scan/${scan.id}`);
    } catch (err) {
      const e2 = err instanceof ApiError ? err : null;
      if (e2 && (e2.status === 400 || e2.status === 429)) setServerError(e2.message);
      else toast(e2?.message ?? 'Could not start the scan.', 'error');
      inputRef.current?.focus();
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        void submit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="frisq-dashboard-grid">
      <div className="min-w-0">
        <header className="mb-6 max-w-2xl">
          <h1 className="frisq-heading">Scan. Fix. Detect.</h1>
          <p className="mt-3 max-w-xl text-[15px] text-dim">
            Inspect websites, software projects and running applications. Turn real evidence into a repair brief for your coding assistant.
          </p>
        </header>
        <Link to="/" className="w95-btn px-3 py-2 mb-3">← Dashboard</Link>
        <form onSubmit={submit} noValidate className="panel overflow-hidden" aria-label="Start a website scan">
          <div className="w95-title is-small">
            <PixelIcon name="search" size={16} />
            <span className="w95-title-text">scan.frisq</span>
            <span className="hidden text-xs font-normal sm:inline">public websites only, no login required</span>
          </div>
          <div className="space-y-5 p-4 sm:p-5">
            <div>
              <label htmlFor="url" className="mb-2 block text-sm font-bold">
                Website URL
              </label>
              <div className={`w95-sunk flex items-stretch ${error ? 'outline outline-2 -outline-offset-2 outline-bad' : ''}`}>
                <span className="hidden select-none items-center border-r border-line px-3 font-mono text-xs text-faint sm:flex" aria-hidden>
                  1
                </span>
                <span className="hidden select-none items-center pl-3 font-mono text-[13px] sm:flex" aria-hidden>
                  <span className="syn-fn">frisq</span>&nbsp;<span className="syn-key">scan</span>&nbsp;
                </span>
                <input
                  ref={inputRef}
                  id="url"
                  name="url"
                  type="text"
                  inputMode="url"
                  autoComplete="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="example.com"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    setServerError(null);
                  }}
                  onBlur={() => setTouched(true)}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? 'url-error' : 'url-hint'}
                  className="w95-bare min-h-12 min-w-0 flex-1 px-3 font-mono text-[14px] text-fg focus:outline-none"
                />
              </div>
              {error ? (
                <p id="url-error" role="alert" className="mt-2 flex items-start gap-1.5 text-[13px] font-bold text-bad">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  {error}
                </p>
              ) : (
                <p id="url-hint" className="mt-2 text-[13px] text-faint">
                  Paste a domain or full address. https:// is assumed when you leave it out.
                </p>
              )}
            </div>

            <fieldset>
              <legend className="mb-2 text-sm font-bold">Scan mode</legend>
              <div className="grid gap-3 md:grid-cols-3">
                {SCAN_MODES.map((m) => (
                  <ModeCard key={m} mode={m} selected={mode === m} onSelect={() => setMode(m)} />
                ))}
              </div>
            </fieldset>

            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" variant="primary" size="lg" loading={submitting} disabled={noBudget || configPending} className="w-full sm:w-auto">
                Start scan
                <ArrowRight className="size-4" aria-hidden />
              </Button>
              <p className="text-[13px] text-faint">
                <kbd className="w95-tag font-mono">Ctrl</kbd> + <kbd className="w95-tag font-mono">Enter</kbd> to start
              </p>
              {noBudget && <p className="w-full text-[13px] font-bold text-bad">You have used today&apos;s free scans. The counter resets at 00:00 UTC.</p>}
            </div>
          </div>
        </form>
      </div>

      <aside className="flex min-w-0 flex-col gap-4" aria-label="Recent activity and limits">
        <RecentScans />
        <BudgetCard />
      </aside>
    </div>
  );
}

const ACTIONS: {title:string; description:string; to:string; icon:IconName}[] = [
  {title:'Website Scan',description:'Quick, deep and AI visibility scans.',to:'/?view=website',icon:'search'},
  {title:'Local Project Audit',description:'Inspect source, dependencies and configuration.',to:'/local',icon:'folderOpen'},
  {title:'Running App Audit',description:'Test an authorised running application.',to:'/local?kind=runtime',icon:'window'},
  {title:'Saved Projects / History',description:'Open saved projects and previous reports.',to:'/local?view=projects',icon:'history'},
];
const ENGINES = [['frisq','Original FRISQ'],['gitleaks','Gitleaks'],['semgrep','Semgrep'],['trivy','Trivy'],['zap','ZAP'],['playwright','Playwright']] as const;
function UnifiedDashboard() {
  useDocumentTitle('');
  const [status,setStatus] = useState<'checking'|'online'|'offline'>('checking');
  const [tools,setTools] = useState<ToolInfo[] | null>(null);
  const [jobs,setJobs] = useState<LocalJob[] | null>(null);
  useEffect(() => {
    let active = true;
    const ctl = new AbortController();
    localApi.status(ctl.signal).then(r => {
      if (!active) return;
      if (!r.local) {setStatus('offline');return;}
      setStatus('online');
      void localApi.tools().then(x => {if(active)setTools(x.tools);}).catch(() => {});
      void localApi.jobs().then(x => {if(active)setJobs(x.jobs.slice(0,3));}).catch(() => {});
    }).catch(() => {if(active)setStatus('offline');});
    return () => {active=false;ctl.abort();};
  },[]);
  return <div className="frisq-dashboard-grid">
    <div className="frisq-dashboard-main">
      <header className="frisq-intro"><h1 className="frisq-heading">Scan. Fix. Detect.</h1><p>Audit websites, local projects and running applications in one place.</p></header>
      <div className="frisq-action-grid" aria-label="Choose inspection target">
        {ACTIONS.map(a=><Link className="frisq-action" to={a.to} key={a.title}><span className="frisq-action-icon w95-sunk"><PixelIcon name={a.icon} size={32}/></span><span><strong>{a.title}</strong><span className="frisq-action-description">{a.description}</span></span><ArrowRight className="size-5" aria-hidden/></Link>)}
      </div>
      <section className="panel frisq-engines" aria-label="Scan engines"><PanelTitle>Scan Engines</PanelTitle><div className="frisq-engine-grid">{ENGINES.map(([id,label])=>{const tool=tools?.find(t=>t.tool===id);const state=tool?(tool.available?'Located':'Not located'):status==='checking'?'Checking…':status==='offline'?'Local service offline':'Not verified';return <Link to="/local?view=tools" key={id}><strong>{label}</strong><span className={tool?.available?'text-ok':tool?'text-warn':'text-dim'}><span className="frisq-status-dot" aria-hidden/>{state}</span></Link>;})}</div><p className="frisq-engine-note">Availability only; execution and versions are verified separately.</p></section>
    </div>
    <aside className="frisq-dashboard-aside" aria-label="Recent activity and status">
      <RecentScans />
      {jobs && jobs.length>0 && <section className="panel"><PanelTitle right={<Link className="text-white underline" to="/local?view=history">View all</Link>}>Recent local audits</PanelTitle><ul className="divide-y divide-line">{jobs.map(j=><li key={j.id}><Link className="frisq-job" to={`/local/${j.id}`}><strong>{j.label}</strong><span>{j.state.replaceAll('_',' ')} · {timeAgo(Date.parse(j.created))}</span></Link></li>)}</ul></section>}
      <section className="panel"><PanelTitle>System Status</PanelTitle><div className="frisq-status-body"><p role="status" className={status==='online'?'text-ok':'text-dim'}><strong>{status==='online'?'Local service connected':status==='checking'?'Checking local service…':'Local service not connected'}</strong></p><p>{status==='online'?'Local audit service is responding.':'Website scans remain available.'}</p></div></section>
      <BudgetCard />
    </aside>
  </div>;
}
export function DashboardPage() {
  const [params] = useSearchParams();
  return params.get('view')==='website'||params.has('url')||params.has('mode')?<WebsiteScanPage/>:<UnifiedDashboard/>;
}
