import { ArrowDownRight, ArrowRight, ArrowUpRight, Equal, TriangleAlert } from '../win95/icons';
import { useState, type ReactNode } from 'react';
import type { ComparedFinding, Comparison } from '../../../shared/compare';
import { formatDateTime } from '../../lib/format';
import { SeverityBadge } from '../Badges';

function Group({ title, tone, items, empty, icon }: { title: string; tone: string; items: ComparedFinding[]; empty: string; icon: ReactNode }) {
  return (
    <section className="panel min-w-0 p-4" aria-label={title}>
      <h3 className={`flex items-center gap-2 text-sm font-semibold ${tone}`}>
        {icon}
        {title} <span className="font-mono text-xs text-faint">({items.length})</span>
      </h3>
      {items.length === 0 ? (
        <p className="mt-2 text-[13px] text-faint">{empty}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {items.map((f) => (
            <li key={f.id} className="flex items-start gap-2 text-[13px]">
              <SeverityBadge severity={f.severity} className="mt-0.5 shrink-0" />
              <span className="min-w-0">
                <span className="block break-words">{f.title}</span>
                {f.affectedCount > 1 && <span className="text-xs text-faint">{f.affectedCount} pages</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ComparePanel({ comparison, baselineLabel }: { comparison: Comparison; baselineLabel?: string }) {
  const [metric,setMetric]=useState('');
  const c = comparison;
  const delta = c.scoreDelta;
  return (
    <div className="space-y-4">
      <div className="panel flex flex-wrap items-center gap-x-6 gap-y-3 p-4">
        <div>
          <p className="eyebrow">Score change</p>
          {delta === null ? (
            <p className="mt-1 text-sm text-dim">Not comparable</p>
          ) : (
            <p className={`mt-1 flex items-center gap-1.5 font-mono text-2xl font-semibold tabular ${delta > 0 ? 'text-ok' : delta < 0 ? 'text-bad' : 'text-dim'}`}>
              {delta > 0 ? <ArrowUpRight className="size-5" aria-hidden /> : delta < 0 ? <ArrowDownRight className="size-5" aria-hidden /> : <Equal className="size-5" aria-hidden />}
              {delta > 0 ? `+${delta}` : delta}
              <span className="text-sm font-normal text-faint">
                ({c.baseline.overall ?? '--'} <ArrowRight className="inline size-3" aria-hidden /> {c.current.overall ?? '--'})
              </span>
            </p>
          )}
        </div>
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {[
            ['Resolved', c.resolved.length, 'text-ok'],
            ['New', c.new.length, 'text-bad'],
            ['Unchanged', c.unchanged.length, 'text-dim'],
            ['Changed', c.changed.length, 'text-warn'],
            ['Unverified', c.unverified.length, 'text-faint'],
          ].map(([label, n, tone]) => (
            
    <div key={label as string}>
      <dt>
        <button type="button" className="w95-btn px-2 py-1 text-xs"
          disabled={!c.findingsComparable}
          aria-pressed={metric===label}
          onClick={()=>setMetric(m=>m===label?'':String(label))}>
          {label} <strong className={`font-mono text-lg ${tone}`}>{n}</strong>
        </button>
      </dt>
      <dd className="sr-only">{n}</dd>
    </div>
    
          ))}
        </dl>
        <p className="ml-auto text-xs text-faint">
          {baselineLabel ?? 'Baseline'}: {formatDateTime(c.baseline.completedAt)}
          <br />
          Latest: {formatDateTime(c.current.completedAt)}
        </p>
      </div>

      {c.reason && (
        <div role="note" className="flex items-start gap-2 rounded-panel border border-warn/40 bg-warn/10 p-3 text-sm text-warn">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {c.reason}
        </div>
      )}

      {c.findingsComparable && (
        <div className="grid gap-4 lg:grid-cols-2">
          {(!metric||metric==='Resolved')&&<Group title="Resolved issues" tone="text-ok" items={c.resolved} empty="Nothing was confirmed fixed yet." icon={<ArrowUpRight className="size-4" aria-hidden />} />}
          {(!metric||metric==='New')&&<Group title="New issues" tone="text-bad" items={c.new} empty="No new issues appeared." icon={<ArrowDownRight className="size-4" aria-hidden />} />}
          {(!metric||metric==='Unchanged')&&<Group title="Unchanged issues" tone="text-dim" items={c.unchanged} empty="No issue stayed the same." icon={<Equal className="size-4" aria-hidden />} />}
          {(!metric||metric==='Unverified')&&<Group title="Not verified in the later scan" tone="text-faint" items={c.unverified} empty="Every earlier issue was tested again." icon={<TriangleAlert className="size-4" aria-hidden />} />}
          {(!metric||metric==='Changed')&&(c.changed.length>0||metric==='Changed') && (
            <section className="panel p-4 lg:col-span-2" aria-label="Changed issues">
              <h3 className="text-sm font-semibold text-warn">
                Changed <span className="font-mono text-xs text-faint">({c.changed.length})</span>
              </h3>
              {c.changed.length===0&&<p>No changed issues.</p>}<ul className="mt-3 space-y-2">
                {c.changed.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-2 text-[13px]">
                    <span className={f.direction === 'improved' ? 'text-ok' : 'text-bad'}>{f.direction === 'improved' ? 'Improved' : 'Worsened'}</span>
                    <span className="min-w-0 break-words">{f.title}</span>
                    <span className="font-mono text-xs text-faint">
                      {f.before.severity}/{f.before.affectedCount} → {f.after.severity}/{f.after.affectedCount}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
