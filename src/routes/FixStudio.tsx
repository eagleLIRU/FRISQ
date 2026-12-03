import { ArrowLeft, Check, Copy, Download, MessageSquare, MousePointer2, RotateCcw, Sparkles, SquareTerminal, TriangleAlert, Wand2 } from '../components/win95/icons';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { Finding, ScanReport } from '../../shared/types';
import { ASSISTANTS, assistantLabel, generatePrompt, promptFilename, type Assistant } from '../../shared/prompts';
import { SeverityBadge } from '../components/Badges';
import { Button } from '../components/Button';
import { EmptyState, ErrorNotice } from '../components/EmptyState';
import { PromptEditor } from '../components/PromptEditor';
import { isEligible } from '../components/results/FindingsTab';
import { hostOfUrl, plural } from '../lib/format';
import { useSelection } from '../lib/selection';
import { useToast } from '../lib/toast';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { useReport } from '../lib/useReport';

const ASSISTANT_ICON: Record<Assistant, ReactNode> = {
  chatgpt: <MessageSquare className="size-4" aria-hidden />,
  claude: <Sparkles className="size-4" aria-hidden />,
  cursor: <MousePointer2 className="size-4" aria-hidden />,
  codex: <SquareTerminal className="size-4" aria-hidden />,
};
const ASSISTANT_KEY = 'webdoc.assistant.v1';

function loadAssistant(): Assistant {
  try {
    const v = localStorage.getItem(ASSISTANT_KEY);
    if (ASSISTANTS.some((a) => a.id === v)) return v as Assistant;
  } catch {
    /* default */
  }
  return 'claude';
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function Studio({ scanId, report }: { scanId: string; report: ScanReport }) {
  const toast = useToast();
  const sel = useSelection(scanId);
  const [assistant, setAssistantState] = useState<Assistant>(loadAssistant);
  const [edited, setEdited] = useState<string | null>(null);
  const [baseline, setBaseline] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const titleId = useId();
  const groupId = useId();

  const selectedFindings = useMemo(() => report.findings.filter((f) => sel.selected.includes(f.id)), [report.findings, sel.selected]);
  const generated = useMemo(() => generatePrompt({ assistant, report, findings: selectedFindings }), [assistant, report, selectedFindings]);
  const text = edited ?? generated;
  const isEdited = edited !== null && edited !== baseline;
  const stale = isEdited && baseline !== generated;
  const eligible = report.findings.filter(isEligible);

  const setAssistant = (a: Assistant) => {
    setAssistantState(a);
    try {
      localStorage.setItem(ASSISTANT_KEY, a);
    } catch {
      /* optional */
    }
  };
  const onEdit = (v: string) => {
    if (edited === null) setBaseline(generated);
    setEdited(v);
  };
  const regenerate = () => {
    setEdited(null);
    setBaseline(null);
    toast('Prompt regenerated from the current selection.', 'success');
  };
  const reset = () => {
    if (baseline !== null) setEdited(baseline);
    toast('Your edits were discarded.', 'info');
  };
  const copy = async () => {
    const ok = await copyText(text);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
      toast('Prompt copied to the clipboard.', 'success');
    } else toast('Copy was blocked by the browser. Select the text and press Ctrl+C.', 'error');
  };
  const download = () => {
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = promptFilename({ report, assistant });
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const lines = text === '' ? 0 : text.split('\n').length;
  const words = text.trim() === '' ? 0 : text.trim().split(/\s+/).length;

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Link to={`/scan/${scanId}?tab=findings`} className="inline-flex min-h-9 items-center gap-1.5 text-sm text-dim hover:text-fg">
          <ArrowLeft className="size-4" aria-hidden /> Back to {hostOfUrl(report.url)}
        </Link>
      </div>
      <header className="mb-5">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <Wand2 className="size-6 text-accent" aria-hidden /> AI Fix Studio
        </h1>
        <p className="mt-1 max-w-3xl text-[14px] text-dim">
          Turn real findings into one repair prompt for your coding assistant. Prompts are built locally from your scan results; nothing is sent to any AI service.
        </p>
      </header>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <section className="panel p-4" aria-labelledby={groupId}>
            <h2 id={groupId} className="text-sm font-semibold">
              Coding assistant
            </h2>
            <div role="radiogroup" aria-labelledby={groupId} className="mt-3 grid grid-cols-2 gap-2">
              {ASSISTANTS.map((a) => (
                <label key={a.id} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-ctl border px-3 text-sm transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${assistant === a.id ? 'border-accent bg-accent/10 text-fg' : 'border-line-strong text-dim hover:text-fg'}`}>
                  <input type="radio" name="assistant" value={a.id} checked={assistant === a.id} onChange={() => setAssistant(a.id)} className="sr-only" />
                  {ASSISTANT_ICON[a.id]}
                  {a.label}
                  {assistant === a.id && <Check className="ml-auto size-4 text-accent" aria-hidden />}
                </label>
              ))}
            </div>
            <p className="mt-3 text-[13px] text-faint">{ASSISTANTS.find((a) => a.id === assistant)?.hint}</p>
          </section>

          <section className="panel min-h-0" aria-labelledby={`${groupId}-issues`}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <h2 id={`${groupId}-issues`} className="text-sm font-semibold">
                Issues <span className="font-mono text-xs text-faint">{sel.selected.length}/{report.findings.length}</span>
              </h2>
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => sel.set(eligible.map((f) => f.id))} disabled={eligible.length === 0}>
                  Select all eligible
                </Button>
                <Button size="sm" variant="ghost" onClick={sel.clear} disabled={sel.selected.length === 0}>
                  Clear
                </Button>
              </div>
            </div>
            {report.findings.length === 0 ? (
              <p className="p-4 text-sm text-dim">This scan found no failed or warning checks, so there is nothing to fix.</p>
            ) : (
              <ul className="max-h-[26rem] divide-y divide-line overflow-y-auto">
                {report.findings.map((f: Finding) => (
                  <li key={f.id}>
                    <label className={`flex cursor-pointer items-start gap-3 px-4 py-3 transition-colors hover:bg-raised/50 ${sel.selected.includes(f.id) ? 'bg-accent/[0.05]' : ''}`}>
                      <input type="checkbox" checked={sel.selected.includes(f.id)} onChange={() => sel.toggle(f.id)} className="mt-1 size-4 shrink-0 accent-[var(--color-accent)]" />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <SeverityBadge severity={f.severity} />
                          {f.affectedCount > 1 && <span className="font-mono text-xs text-faint">{f.affectedCount} pages</span>}
                        </span>
                        <span className="mt-1 block text-[13.5px]">{f.title}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section className="panel flex min-w-0 flex-col overflow-hidden" aria-labelledby={titleId}>
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-sunken px-3 py-2">
            <h2 id={titleId} className="min-w-0 truncate font-mono text-xs text-dim" title={promptFilename({ report, assistant })}>
              {promptFilename({ report, assistant })}
            </h2>
            {isEdited && <span className="rounded-tag border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-[11px] text-warn">edited</span>}
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="ghost" onClick={reset} disabled={!isEdited} icon={<RotateCcw className="size-3.5" aria-hidden />} title="Discard your edits and return to the generated text">
                Reset
              </Button>
              <Button size="sm" variant="secondary" onClick={regenerate} disabled={selectedFindings.length === 0 && edited === null} icon={<Wand2 className="size-3.5" aria-hidden />} title="Rebuild the prompt from the current selection (replaces edits)">
                Regenerate
              </Button>
              <Button size="sm" variant="secondary" onClick={download} disabled={text === ''} icon={<Download className="size-3.5" aria-hidden />}>
                Download .md
              </Button>
              <Button size="sm" variant="primary" onClick={copy} disabled={text === ''} icon={copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}>
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
          </div>

          {stale && (
            <div role="status" className="flex flex-wrap items-center gap-3 border-b border-warn/30 bg-warn/10 px-3 py-2 text-[13px] text-warn">
              <TriangleAlert className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">Your selection or assistant changed after you edited this prompt. Your edits are kept until you regenerate.</span>
              <Button size="sm" variant="secondary" onClick={regenerate}>
                Regenerate (replaces edits)
              </Button>
            </div>
          )}

          {selectedFindings.length === 0 && edited === null ? (
            <EmptyState icon={<Wand2 className="size-5" aria-hidden />} title="Select at least one issue">
              Pick issues on the left and FRISQ will assemble a single repair prompt with their real evidence, fixes and safeguards for {assistantLabel(assistant)}.
            </EmptyState>
          ) : (
            <PromptEditor value={text} onChange={onEdit} labelledBy={titleId} className="h-[min(68vh,44rem)] min-h-[22rem]" />
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line bg-sunken px-3 py-2 font-mono text-[11.5px] text-faint tabular">
            <span>{plural(selectedFindings.length, 'issue')}</span>
            <span>{lines} lines</span>
            <span>{words} words</span>
            <span>{text.length} chars</span>
            <span>~{Math.ceil(text.length / 4)} tokens</span>
            <span className="ml-auto font-sans text-xs text-faint">Crawled content in the prompt is fenced as untrusted data.</span>
          </div>
        </section>
      </div>
    </div>
  );
}

export default function FixStudioPage() {
  const { id } = useParams();
  const { loading, report, error, retry } = useReport(id ?? '', Boolean(id));
  useDocumentTitle(report ? `Fix Studio: ${hostOfUrl(report.url)}` : 'AI Fix Studio');
  if (!id) return null;
  if (loading) return <div className="space-y-4" role="status" aria-label="Loading"><div className="skeleton h-10 w-64" /><div className="skeleton h-96 w-full" /></div>;
  if (error) return <ErrorNotice title="The report could not be loaded" action={<Button size="sm" onClick={retry}>Try again</Button>}>{error.message}</ErrorNotice>;
  if (!report) {
    return (
      <div className="panel">
        <EmptyState icon={<Wand2 className="size-5" aria-hidden />} title="This scan has no report" action={<Link to="/" className="text-sm text-accent underline-offset-4 hover:underline">Back to the dashboard</Link>}>
          The AI Fix Studio needs a finished report with findings.
        </EmptyState>
      </div>
    );
  }
  return <Studio key={id} scanId={id} report={report} />;
}
