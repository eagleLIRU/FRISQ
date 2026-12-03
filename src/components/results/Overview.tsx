import { useState } from 'react';
import { getCheck } from '../../../shared/checks';
import { ChecksTab } from './ChecksTab';
import { PagesTab } from './PagesTab';
import { ChevronDown, FileSearch, TriangleAlert } from '../win95/icons';
import type { Finding, ScanReport } from '../../../shared/types';
import { plural } from '../../lib/format';
import { SeverityBadge } from '../Badges';
import { MiniBar, ScoreChip, ScoreRing, scoreTone, TONE_TEXT } from '../Score';

function Stat({ label, value, tone = 'text-fg', hint, onClick }: { label: string; value: string | number; tone?: string; hint?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="panel w-full cursor-pointer px-4 py-3 text-left">
      <p className="text-xs text-faint">{label}</p>
      <p className={`mt-0.5 font-mono text-2xl font-semibold tabular ${tone}`}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-faint">{hint}</p>}
<span className="text-xs text-accent">View details [+]</span>
</button>
  );
}

export function Overview({ report, selected, onToggle, onOpenFindings }: { report: ScanReport; selected: string[]; onToggle: (id: string) => void; onOpenFindings: () => void }) {
  const [metric,setMetric]=useState('');
  const choose=(value:string)=>setMetric(old=>old===value?'':value);
  const s = report.scores;
  const c = report.counts;
  const top = report.findings.filter((f) => f.severity !== 'info').slice(0, 5);
  const partial = report.status !== 'completed';
  return (
    <div className="space-y-6">
      {partial && (
        <div role="note" className="flex items-start gap-3 rounded-panel border border-warn/40 bg-warn/10 p-4 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
          <div>
            <p className="font-semibold text-warn">
              {report.status === 'partial' ? 'Partial scan' : report.status === 'cancelled' ? 'Cancelled scan' : report.status === 'interrupted' ? 'Interrupted scan' : 'Scan could not complete'}
            </p>
            <p className="mt-1 text-dim">
              {report.status === 'partial' && 'A limit stopped the scan early, so these results describe only the pages and checks that were completed.'}
              {report.status === 'cancelled' && 'You cancelled this scan. The results below use only the evidence collected before it stopped; unfinished checks are marked as not tested.'}
              {report.status === 'interrupted' && 'This scan stopped receiving steps for a long time. The results below use only the evidence collected before it stopped.'}
              {report.status === 'failed' && 'The website could not be analysed. Checks that depend on page content were not tested.'}
            </p>
            {report.scope.limitsHit.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-dim">
                {report.scope.limitsHit.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[auto_minmax(0,1fr)]">
        <section className="panel flex flex-col items-center gap-4 p-5 sm:flex-row lg:flex-col" aria-label="Overall score">
          <ScoreRing score={s.overall} />
          <div className="max-w-[16rem] text-center text-[13px] text-dim sm:text-left lg:text-center">
            {s.overall === null ? (
              <p>
                Not enough evidence for an overall score: only {Math.round(s.coverage * 100)}% of applicable checks could be tested. FRISQ never counts untested checks as passed.
              </p>
            ) : (
              <p>
                Based on <span className="text-fg">{Math.round(s.coverage * 100)}%</span> of applicable checks. Untested checks are excluded, not counted as passed.
              </p>
            )}
            {s.cappedBy.length > 0 && (
              <p className="mt-2 text-warn">
                Capped at {s.overall} because of a critical failure (uncapped: {s.uncappedOverall}).
              </p>
            )}
          </div>
        </section>

        <section className="panel p-5" aria-labelledby="cats-h">
          <h2 id="cats-h" className="text-sm font-semibold">
            Category scores
          </h2>
          <ul className="mt-4 space-y-4">
            {s.categories.map((cat) => (
              <li key={cat.category}>
                <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                  <button type="button" className="text-left text-accent underline" onClick={()=>choose(`category:${cat.category}`)}>{cat.label} [+]</button>
                  <span className="flex items-center gap-2">
                    <span className="text-xs text-faint">
                      {cat.scoredChecks}/{cat.totalChecks} tested
                    </span>
                    <ScoreChip score={cat.score} />
                  </span>
                </div>
                <MiniBar value={cat.score} tone={scoreTone(cat.score)} />
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat onClick={()=>choose('pages')} label="Pages examined" value={report.scope.pagesExamined} hint={report.scope.pagesDiscovered > report.scope.pagesExamined ? `of ≥ ${report.scope.pagesDiscovered} found` : undefined} />
        <Stat onClick={()=>choose('passed')} label="Passed" value={c.passed} tone="text-ok" />
        <Stat onClick={()=>choose('failed')} label="Failed" value={c.failed} tone={c.failed ? 'text-bad' : 'text-fg'} />
        <Stat onClick={()=>choose('warning')} label="Warnings" value={c.warning} tone={c.warning ? 'text-warn' : 'text-fg'} />
        <Stat onClick={()=>choose('not_tested')} label="Not tested" value={c.notTested} tone="text-dim" 
    />
    <Stat label="Not applicable" value={c.notApplicable}
      onClick={()=>choose('not_applicable')}/>
    </div>

    {metric&&<section className="panel space-y-3 p-4">
      <div className="flex justify-between gap-2">
        <h2 className="font-semibold">
          {metric==='pages'?'Pages examined':
            metric.replace('category:','').replaceAll('_',' ')}
        </h2>
        <button type="button" className="w95-btn px-3 py-1"
          onClick={()=>setMetric('')}>Close details</button>
      </div>

      {metric==='pages'?<PagesTab pages={report.pages}/>:
        <ChecksTab key={metric} checks={report.checks.filter(c=>
          metric.startsWith('category:')
          ?getCheck(c.id)?.category===metric.slice(9)
          :c.status===metric
        )}/>}
    </section>}
    

      <section className="panel" aria-labelledby="top-h">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 id="top-h" className="text-sm font-semibold">
            Most important issues
          </h2>
          <button type="button" onClick={onOpenFindings} className="text-[13px] text-accent underline-offset-4 hover:underline">
            All {report.findings.filter((f) => f.severity !== 'info').length} findings
          </button>
        </div>
        {top.length === 0 ? (
          <p className="flex items-center gap-2 p-4 text-sm text-dim">
            <FileSearch className="size-4" aria-hidden /> No failed or warning checks. Nothing to fix from this scan.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {top.map((f) => (
              <TopIssue key={f.id} f={f} checked={selected.includes(f.id)} onToggle={() => onToggle(f.id)} />
            ))}
          </ul>
        )}
      </section>

      <section className="panel" aria-labelledby="scope-h">
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
            <h2 id="scope-h" className="text-sm font-semibold">
              Scope and limitations
            </h2>
            <ChevronDown className="size-4 text-faint transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="space-y-4 border-t border-line px-4 py-4 text-[13px] text-dim">
            <p>
              {plural(report.scope.pagesExamined, 'page')} analysed · {plural(report.scope.requestsUsed, 'request')} used (budget {report.scope.maxRequests}) · {plural(report.scope.linksChecked, 'link')} verified.
            </p>
            {report.scope.notes.length > 0 && (
              <ul className="list-disc space-y-1 pl-5">
                {report.scope.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
            <div>
              <p className="mb-1 font-medium text-fg">What this scan cannot tell you</p>
              <ul className="list-disc space-y-1 pl-5">
                {report.limitations.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
          </div>
        </details>
      </section>
    </div>
  );
}

function TopIssue({ f, checked, onToggle }: { f: Finding; checked: boolean; onToggle: () => void }) {
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Select issue: ${f.title}`} className="mt-1 size-4 shrink-0 accent-[var(--color-accent)]" />
      <SeverityBadge severity={f.severity} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{f.title}</p>
        <p className="mt-0.5 text-[13px] text-dim">{f.description}</p>
      </div>
      <span className={`hidden shrink-0 font-mono text-xs sm:block ${TONE_TEXT.none}`}>{f.affectedCount > 1 ? `${f.affectedCount} pages` : ''}</span>
    </li>
  );
}
