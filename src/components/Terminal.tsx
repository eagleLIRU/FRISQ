import { ArrowDownToLine, Ban, Check, ChevronRight, CircleAlert, Loader2, Pause, Play, TriangleAlert, X } from './win95/icons';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { NextTask } from '../../shared/api';
import type { EventStage, EventStatus } from '../../shared/types';
import { clockTime, relSeconds } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import type { TermEntry } from '../lib/useScanRunner';
import { Button } from './Button';
import { JsonView } from './JsonView';
import { PixelIcon } from './win95/PixelIcon';

const STATUS_STYLE: Record<EventStatus, { glyph: string; text: string; icon: 'lead' | 'check' | 'warn' | 'bad' | 'dot' }> = {
  running: { glyph: '>', text: 'text-accent', icon: 'lead' },
  ok: { glyph: '✓', text: 'text-fg', icon: 'check' },
  warn: { glyph: '!', text: 'text-warn', icon: 'warn' },
  error: { glyph: '✗', text: 'text-bad', icon: 'bad' },
  info: { glyph: '·', text: 'text-dim', icon: 'dot' },
};
const GLYPH_COLOR: Record<EventStatus, string> = { running: 'text-accent', ok: 'text-ok', warn: 'text-warn', error: 'text-bad', info: 'text-faint' };
const STATUS_WORD: Record<EventStatus, string> = { running: 'In progress', ok: 'Success', warn: 'Warning', error: 'Error', info: 'Info' };

const STAGES: Array<{ id: EventStage; label: string }> = [
  { id: 'validate', label: 'Validate' },
  { id: 'connect', label: 'Connect' },
  { id: 'robots', label: 'robots.txt' },
  { id: 'sitemap', label: 'Sitemap' },
  { id: 'llms', label: 'llms.txt' },
  { id: 'crawl', label: 'Crawl' },
  { id: 'links', label: 'Links' },
  { id: 'analyse', label: 'Analyse' },
  { id: 'score', label: 'Score' },
  { id: 'report', label: 'Report' },
];

export function StageTracker({ entries, activeStage, mode, finished }: { entries: TermEntry[]; activeStage: string | null; mode: 'quick' | 'deep' | 'ai'; finished: boolean }) {
  const wanted = STAGES.filter((s) => (s.id === 'llms' ? mode === 'ai' : s.id === 'crawl' ? mode !== 'quick' : s.id === 'links' ? mode === 'deep' : true));
  const done = new Set(entries.filter((e) => e.origin === 'server' && e.status !== 'running' && e.status !== 'info').map((e) => e.stage));
  return (
    <ol className="flex flex-wrap gap-1.5 bg-panel px-2 py-2" aria-label="Scan stages">
      {wanted.map((s) => {
        const isDone = done.has(s.id) && (finished || s.id !== activeStage);
        const isActive = !finished && s.id === activeStage;
        return (
          <li
            key={s.id}
            aria-current={isActive ? 'step' : undefined}
            className={`w95-tag font-mono text-[11.5px] ${isActive ? 'font-bold text-accent' : isDone ? 'text-ok' : 'text-faint'}`}
          >
            {isActive ? <Loader2 className="size-3 animate-spin" aria-hidden /> : isDone ? <Check className="size-3" aria-hidden /> : null}
            {s.label}
            <span className="sr-only">{isActive ? ' (in progress)' : isDone ? ' (done)' : ' (pending)'}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Line({ entry, start, clock }: { entry: TermEntry; start: number; clock: 'relative' | 'clock' }) {
  const [open, setOpen] = useState(false);
  const st = STATUS_STYLE[entry.status];
  const hasEvidence = Boolean(entry.evidence && Object.keys(entry.evidence).length > 0);
  return (
    <div className="w95-type-line px-3 py-[3px] hover:bg-white/10 data-[open=true]:bg-white/10" data-open={open} data-entry-status={entry.status} data-origin={entry.origin}>
      <div className="flex items-start gap-3">
        <span className="w-[4.2rem] shrink-0 select-none pt-px text-right text-[11.5px] text-faint tabular" aria-hidden>
          {clock === 'relative' ? relSeconds(entry.ts, start) : clockTime(entry.ts)}
        </span>
        <span className={`w-3 shrink-0 select-none text-center font-semibold ${GLYPH_COLOR[entry.status]}`} aria-hidden>
          {st.glyph}
        </span>
        <p className={`min-w-0 flex-1 whitespace-pre-wrap break-words ${st.text} ${entry.origin === 'client' ? 'italic' : ''}`}>
          <span className="sr-only">{STATUS_WORD[entry.status]}: </span>
          {entry.message}
        </p>
        {hasEvidence && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label={`${open ? 'Hide' : 'Show'} evidence for: ${entry.message}`}
            className="-my-0.5 inline-flex shrink-0 items-center gap-0.5 px-1.5 py-0.5 text-[11px] text-faint hover:bg-raised hover:text-fg"
          >
            <ChevronRight className={`size-3.5 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden />
            evidence
          </button>
        )}
      </div>
      {open && hasEvidence && (
        <div className="ml-[5.4rem] mt-1 border border-line-strong bg-sunken p-3">
          <JsonView value={entry.evidence} />
        </div>
      )}
    </div>
  );
}

interface TerminalProps {
  entries: TermEntry[];
  running: boolean;
  next: NextTask | null;
  progress: number;
  title?: string;
  stagesFor?: 'quick' | 'deep' | 'ai';
  finished?: boolean;
  cancelling?: boolean;
  paused?: boolean;
  retrying?: { attempt: number; max: number } | null;
  onCancel?: () => void;
  onResume?: () => void;
  /** Fixed height class for the log area. */
  heightClass?: string;
}

export function Terminal({ entries, running, next, progress, title = 'WEBDOC / AUDIT ENGINE', stagesFor, finished = false, cancelling = false, paused = false, retrying, onCancel, onResume, heightClass = 'h-[min(58vh,540px)]' }: TerminalProps) {
  const { prefs, setPref } = usePrefs();
  // pausedAt = number of entries when the user paused following (null while following); unseen lines are derived from it.
  const [pausedAt, setPausedAt] = useState<number | null>(prefs.autoFollow ? null : 0);
  const following = pausedAt === null;
  const unseen = pausedAt === null ? 0 : Math.max(0, entries.length - pausedAt);
  const scroller = useRef<HTMLDivElement>(null);
  const first = entries[0]?.ts ?? 0;

  const jump = useCallback(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    if (following) jump();
  }, [entries.length, following, jump]);

  const resumeFollowing = () => {
    setPausedAt(null);
    setPref('autoFollow', true);
    requestAnimationFrame(jump);
  };

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 28;
    if (!atBottom && following) setPausedAt(entries.length);
    if (atBottom && !following) setPausedAt(null);
  };

  const pct = Math.round(Math.min(1, progress) * 100);

  return (
    <section className="panel overflow-hidden" aria-label="Live scan terminal">
      <div className="w95-title is-small">
        <PixelIcon name="terminal" size={16} />
        <span className="w95-title-text">{title}</span>
        <span className="w95-ctl" aria-hidden="true">
          <span>_</span>
          <span>×</span>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2 bg-panel px-2 py-1.5">
        <span className="text-xs text-faint">Live output from the audit engine</span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPref('terminalClock', prefs.terminalClock === 'relative' ? 'clock' : 'relative')}
            className="w95-btn min-h-6 px-2 text-[11px]"
            title="Switch between elapsed time and wall-clock time"
          >
            {prefs.terminalClock === 'relative' ? '+elapsed' : 'clock'}
          </button>
          <button
            type="button"
            aria-pressed={following}
            onClick={() => {
              if (following) {
                setPausedAt(entries.length);
                setPref('autoFollow', false);
              } else resumeFollowing();
            }}
            className="w95-btn min-h-6 gap-1 px-2 text-[11px]"
            title={following ? 'Pause auto-scroll' : 'Resume auto-scroll'}
          >
            {following ? <Pause className="size-3" aria-hidden /> : <Play className="size-3" aria-hidden />}
            {following ? 'Following' : 'Paused'}
          </button>
        </div>
      </div>

      {stagesFor && <StageTracker entries={entries} activeStage={running ? (next?.stage ?? null) : null} mode={stagesFor} finished={finished} />}

      <div className="w95-dos relative">
        <div
          ref={scroller}
          onScroll={onScroll}
          role="log"
          aria-live="off"
          aria-label="Scan event log"
          tabIndex={0}
          className={`${heightClass} overflow-y-auto py-2 font-mono text-[13px] leading-[1.55]`}
        >
          {entries.length === 0 && <p className="px-4 py-3 text-faint">Waiting for the first event from the audit engine…</p>}
          {entries.map((e) => (
            <Line key={e.key} entry={e} start={first} clock={prefs.terminalClock} />
          ))}
          {running && (
            <div className="flex items-center gap-3 px-3 py-[3px]" aria-hidden>
              <span className="w-[4.2rem] shrink-0" />
              <Loader2 className="size-3 shrink-0 animate-spin text-accent" />
              <span className="text-accent">
                {retrying ? `Reconnecting (attempt ${retrying.attempt} of ${retrying.max})…` : `${next?.label ?? 'Working'}…`}
                <span className="w95-caret" />
              </span>
            </div>
          )}
        </div>
        {!following && unseen > 0 && (
          <button
            type="button"
            onClick={resumeFollowing}
            className="w95-btn absolute bottom-3 left-1/2 -translate-x-1/2 gap-1.5 px-3 text-xs"
          >
            <ArrowDownToLine className="size-3.5" aria-hidden />
            {unseen} new {unseen === 1 ? 'line' : 'lines'}, jump to latest
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 bg-panel px-2 py-2">
        <div className="min-w-[10rem] flex-1">
          <div className="mb-1 flex items-center justify-between font-mono text-[11.5px] text-faint">
            <span>{finished ? 'finished' : paused ? 'paused' : (next?.label ?? 'starting')}</span>
            <span className="tabular">{finished ? '100%' : `${pct}%`}</span>
          </div>
          <div className="w95-progress" role="progressbar" aria-label="Scan progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={finished ? 100 : pct}>
            <div className="w95-bar" style={{ width: `${finished ? 100 : pct}%` }} />
          </div>
        </div>
        {paused && onResume && (
          <Button size="sm" variant="primary" icon={<Play className="size-3.5" aria-hidden />} onClick={onResume}>
            Resume scan
          </Button>
        )}
        {running && !paused && onCancel && (
          <Button size="sm" variant="danger" icon={cancelling ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <X className="size-3.5" aria-hidden />} onClick={onCancel} disabled={cancelling}>
            {cancelling ? 'Cancelling…' : 'Cancel scan'}
          </Button>
        )}
      </div>
    </section>
  );
}

export function TerminalLegend() {
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-faint">
      <span className="inline-flex items-center gap-1"><span className="font-mono text-accent">&gt;</span> running</span>
      <span className="inline-flex items-center gap-1"><span className="font-mono text-ok">✓</span> success</span>
      <span className="inline-flex items-center gap-1"><TriangleAlert className="size-3 text-warn" aria-hidden />warning</span>
      <span className="inline-flex items-center gap-1"><CircleAlert className="size-3 text-bad" aria-hidden />error</span>
      <span className="inline-flex items-center gap-1"><Ban className="size-3" aria-hidden />italic lines are client notices</span>
    </p>
  );
}
