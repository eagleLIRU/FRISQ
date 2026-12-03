import { useMemo, useState } from 'react';
import { CATEGORY_LABELS, CATEGORY_ORDER, getCheck } from '../../../shared/checks';
import type { CheckResult, CheckStatus } from '../../../shared/types';
import { checkStatusLabel, CheckStatusIcon, Tag } from '../Badges';

const FILTERS: Array<{ id: 'all' | CheckStatus; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'failed', label: 'Failed' },
  { id: 'warning', label: 'Warning' },
  { id: 'passed', label: 'Passed' },
  { id: 'not_tested', label: 'Not tested' },
  { id: 'not_applicable', label: 'Not applicable' },
];

export function ChecksTab({ checks }: { checks: CheckResult[] }) {
  const [filter, setFilter] = useState<'all' | CheckStatus>('all');
  const grouped = useMemo(
    () =>
      CATEGORY_ORDER.map((cat) => ({
        cat,
        rows: checks.filter((c) => getCheck(c.id)?.category === cat && (filter === 'all' || c.status === filter)),
      })).filter((g) => g.rows.length > 0),
    [checks, filter],
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter checks by result">
        {FILTERS.map((f) => {
          const n = f.id === 'all' ? checks.length : checks.filter((c) => c.status === f.id).length;
          return (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={`inline-flex min-h-8 items-center gap-1.5 rounded-tag border px-2.5 text-[13px] transition-colors ${filter === f.id ? 'border-accent bg-accent/15 text-fg' : 'border-line-strong text-dim hover:text-fg'}`}
            >
              {f.label} <span className="font-mono text-xs text-dim">{n}</span>
            </button>
          );
        })}
      </div>
      {grouped.map(({ cat, rows }) => (
        <details open key={cat} className="panel overflow-hidden" aria-label={CATEGORY_LABELS[cat]}>
          <summary className="cursor-pointer border-b border-line bg-sunken px-4 py-2.5 text-sm font-semibold">{CATEGORY_LABELS[cat]} ({rows.length})</summary>
          <ul className="divide-y divide-line">
            {rows.map((c) => {
              const def = getCheck(c.id);
              return (
                <li key={c.id} className="flex items-start gap-3 px-4 py-3">
                  <span className="mt-0.5">
                    <CheckStatusIcon status={c.status} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium">{def?.title ?? c.id}</span>
                      <Tag>{c.id}</Tag>
                      {def && def.weight === 0 && <Tag>unscored</Tag>}
                    </p>
                    <p className="mt-0.5 text-[13px] text-dim">
                      <span className="sr-only">{checkStatusLabel(c.status)}: </span>
                      {c.explanation}
                    </p>
                    {c.evidence.length > 0 && c.status !== 'passed' && (
                      <p className="mt-1 break-words font-mono text-xs text-faint">{c.evidence[0]}</p>
                    )}
                  </div>
                  <span className="shrink-0 text-right font-mono text-xs text-faint tabular">{def && def.weight > 0 ? `w${def.weight}` : ''}</span>
                </li>
              );
            })}
          </ul>
        </details>
      ))}
    </div>
  );
}
