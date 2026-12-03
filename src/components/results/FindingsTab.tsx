import { ChevronRight, ListFilter, Search, Sparkles, Wrench, X } from '../win95/icons';
import { useId, useMemo, useState } from 'react';
import { CATEGORY_LABELS, CATEGORY_ORDER } from '../../../shared/checks';
import { severityRank } from '../../../shared/scoring';
import type { Category, Finding, Severity } from '../../../shared/types';
import { SEVERITY_LABEL } from '../../lib/format';
import { Button } from '../Button';
import { SeverityBadge, Tag } from '../Badges';
import { EmptyState } from '../EmptyState';

type SortKey = 'severity' | 'impact' | 'pages' | 'category';
const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export const isEligible = (f: Finding): boolean => f.severity !== 'info';

const safeHttp = (u: string): boolean => /^https?:\/\//i.test(u);

function Evidence({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <div>
      <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-faint">Technical evidence</h4>
      <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-ctl border border-line bg-sunken p-3 font-mono text-[12.5px] leading-relaxed text-dim">
        {lines.map((l, i) => (
          <span key={i} className="block">
            <span className="syn-com select-none">{String(i + 1).padStart(2, '0')}  </span>
            {l}
          </span>
        ))}
      </pre>
    </div>
  );
}

function FindingRow({ f, open, onOpen, checked, onToggle, onFixOne }: { f: Finding; open: boolean; onOpen: () => void; checked: boolean; onToggle: () => void; onFixOne: () => void }) {
  const id = useId();
  return (
    <li className={`transition-colors ${checked ? 'bg-accent/[0.05]' : ''}`} data-finding-id={f.id} data-severity={f.severity}>
      <div className="flex items-start gap-3 px-4 py-3">
        <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Select issue: ${f.title}`} className="mt-1 size-4 shrink-0 accent-[var(--color-accent)]" />
        <button type="button" onClick={onOpen} aria-expanded={open} aria-controls={`${id}-body`} className="flex min-w-0 flex-1 items-start gap-3 text-left">
          <SeverityBadge severity={f.severity} className="mt-0.5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{f.title}</span>
            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-faint">
              <span>{CATEGORY_LABELS[f.category]}</span>
              <span>{f.status === 'failed' ? 'Failed' : 'Warning'}</span>
              {f.affectedCount > 0 && <span>{f.affectedCount === 1 ? '1 affected URL' : `${f.affectedCount} affected pages`}</span>}
              {f.confidence === 'heuristic' && <Tag>heuristic</Tag>}
            </span>
          </span>
          <ChevronRight className={`mt-1 size-4 shrink-0 text-faint transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden />
        </button>
      </div>
      {open && (
        <div id={`${id}-body`} className="space-y-4 border-t border-line/60 bg-panel/60 px-4 py-4 pl-[2.75rem] text-sm sm:pl-[3.25rem]">
          <p className="text-dim">{f.description}</p>
          <Evidence lines={f.evidence} />
          {f.affected.length > 0 && (
            <div>
              <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-faint">Affected URLs{f.affectedCount > f.affected.length ? ` (first ${f.affected.length} of ${f.affectedCount})` : ''}</h4>
              <ul className="space-y-1 font-mono text-[12.5px]">
                {f.affected.map((u) => (
                  <li key={u} className="break-all">
                    {safeHttp(u) ? (
                      <a href={u} target="_blank" rel="noopener noreferrer nofollow" className="text-accent underline-offset-4 hover:underline">
                        {u}
                      </a>
                    ) : (
                      u
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-3">
            <div>
              <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-faint">Why it matters</h4>
              <p className="text-dim">{f.why}</p>
            </div>
            <div>
              <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-faint">Recommended fix</h4>
              <p className="text-dim">{f.fix}</p>
            </div>
            <div>
              <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-faint">How to verify</h4>
              <p className="text-dim">{f.verify}</p>
            </div>
          </div>
          {f.limitation && <p className="rounded-ctl border border-line bg-raised/50 p-3 text-[13px] text-dim"><span className="font-medium text-fg">Limitation:</span> {f.limitation}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant="secondary" icon={<Wrench className="size-3.5" aria-hidden />} onClick={onFixOne}>
              Fix this issue with AI
            </Button>
            <span className="font-mono text-xs text-faint">{f.id}</span>
          </div>
        </div>
      )}
    </li>
  );
}

export function FindingsTab({ findings, selected, onToggle, onSet, onClear, onOpenStudio }: { findings: Finding[]; selected: string[]; onToggle: (id: string) => void; onSet: (ids: string[]) => void; onClear: () => void; onOpenStudio: (ids?: string[]) => void }) {
  const [query, setQuery] = useState('');
  const [sev, setSev] = useState<Severity[]>([]);
  const [cat, setCat] = useState<Category | 'all'>('all');
  const [status, setStatus] = useState<'all' | 'failed' | 'warning'>('all');
  const [sort, setSort] = useState<SortKey>('severity');
  const [open, setOpen] = useState<string | null>(null);
  const qid = useId();

  const counts = useMemo(() => Object.fromEntries(SEVERITIES.map((s) => [s, findings.filter((f) => f.severity === s).length])) as Record<Severity, number>, [findings]);
  const categories = useMemo(() => CATEGORY_ORDER.filter((c) => findings.some((f) => f.category === c)), [findings]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = findings.filter((f) => {
      if (sev.length && !sev.includes(f.severity)) return false;
      if (cat !== 'all' && f.category !== cat) return false;
      if (status !== 'all' && f.status !== status) return false;
      if (!q) return true;
      return [f.title, f.description, f.id, f.fix, ...f.evidence, ...f.affected].some((t) => t.toLowerCase().includes(q));
    });
    const by: Record<SortKey, (a: Finding, b: Finding) => number> = {
      severity: (a, b) => severityRank(a.severity) - severityRank(b.severity) || b.weight - a.weight || a.id.localeCompare(b.id),
      impact: (a, b) => b.weight - a.weight || severityRank(a.severity) - severityRank(b.severity),
      pages: (a, b) => b.affectedCount - a.affectedCount || severityRank(a.severity) - severityRank(b.severity),
      category: (a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || severityRank(a.severity) - severityRank(b.severity),
    };
    return [...list].sort(by[sort]);
  }, [findings, query, sev, cat, status, sort]);

  const filtering = query !== '' || sev.length > 0 || cat !== 'all' || status !== 'all';
  const reset = () => {
    setQuery('');
    setSev([]);
    setCat('all');
    setStatus('all');
  };
  const control = 'min-h-10 rounded-ctl border border-line-strong bg-sunken px-3 text-sm text-fg focus:border-accent focus:outline-none';

  return (
    <div className="space-y-4">
      <div className="panel space-y-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[12rem] flex-1">
            <label htmlFor={qid} className="sr-only">
              Search findings
            </label>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
            <input id={qid} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search title, evidence, URL or check id" className={`${control} w-full pl-9`} />
          </div>
          <label className="sr-only" htmlFor={`${qid}-cat`}>
            Category
          </label>
          <select id={`${qid}-cat`} value={cat} onChange={(e) => setCat(e.target.value as Category | 'all')} className={control}>
            <option value="all">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor={`${qid}-st`}>
            Result
          </label>
          <select id={`${qid}-st`} value={status} onChange={(e) => setStatus(e.target.value as 'all' | 'failed' | 'warning')} className={control}>
            <option value="all">Failed and warnings</option>
            <option value="failed">Failed only</option>
            <option value="warning">Warnings only</option>
          </select>
          <label className="sr-only" htmlFor={`${qid}-sort`}>
            Sort by
          </label>
          <select id={`${qid}-sort`} value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className={control}>
            <option value="severity">Sort: severity</option>
            <option value="impact">Sort: score impact</option>
            <option value="pages">Sort: pages affected</option>
            <option value="category">Sort: category</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by severity">
          <ListFilter className="size-4 text-faint" aria-hidden />
          {SEVERITIES.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={sev.includes(s)}
              disabled={counts[s] === 0}
              onClick={() => setSev((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]))}
              className={`inline-flex min-h-8 items-center gap-1.5 rounded-tag border px-2.5 text-[13px] transition-colors disabled:opacity-40 ${sev.includes(s) ? 'border-accent bg-accent/15 text-fg' : 'border-line-strong text-dim hover:text-fg'}`}
            >
              {SEVERITY_LABEL[s]} <span className="font-mono text-xs text-dim">{counts[s]}</span>
            </button>
          ))}
          {filtering && (
            <button type="button" onClick={reset} className="ml-auto inline-flex items-center gap-1 text-[13px] text-accent hover:underline">
              <X className="size-3.5" aria-hidden /> Clear filters
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-dim">
        <p aria-live="polite">
          Showing <span className="font-mono text-fg">{visible.length}</span> of {findings.length} {findings.length === 1 ? 'finding' : 'findings'}
        </p>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => onSet([...new Set([...selected, ...visible.filter(isEligible).map((f) => f.id)])])} disabled={visible.filter(isEligible).length === 0}>
            Select all eligible{filtering ? ' (shown)' : ''}
          </Button>
          <Button size="sm" variant="ghost" onClick={onClear} disabled={selected.length === 0}>
            Clear selection
          </Button>
        </div>
      </div>

      <div className="panel overflow-hidden">
        {visible.length === 0 ? (
          <EmptyState icon={<Sparkles className="size-5" aria-hidden />} title={findings.length === 0 ? 'No issues found' : 'No findings match your filters'} action={filtering ? <Button size="sm" onClick={reset}>Clear filters</Button> : undefined}>
            {findings.length === 0 ? 'Every tested check passed. Untested checks are listed under All checks.' : 'Try a different search term or remove a filter.'}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {visible.map((f) => (
              <FindingRow key={f.id} f={f} open={open === f.id} onOpen={() => setOpen((o) => (o === f.id ? null : f.id))} checked={selected.includes(f.id)} onToggle={() => onToggle(f.id)} onFixOne={() => onOpenStudio([f.id])} />
            ))}
          </ul>
        )}
      </div>

      {selected.length > 0 && (
        <div className="sticky bottom-12 z-20 flex flex-wrap items-center gap-3 panel px-4 py-3" role="region" aria-label="Selected issues">
          <p className="text-sm">
            <span className="font-mono font-semibold text-accent">{selected.length}</span> {selected.length === 1 ? 'issue' : 'issues'} selected
          </p>
          <Button size="sm" variant="ghost" onClick={onClear}>
            Clear
          </Button>
          <Button variant="primary" className="ml-auto" icon={<Wrench className="size-4" aria-hidden />} onClick={() => onOpenStudio()}>
            Generate fix prompt
          </Button>
        </div>
      )}
    </div>
  );
}
