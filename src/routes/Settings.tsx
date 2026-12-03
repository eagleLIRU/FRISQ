import { Check, Copy, Eye, EyeOff, KeyRound, Trash2, TriangleAlert } from '../components/win95/icons';
import { useId, useState, type ReactNode } from 'react';
import { MODE_LIMITS, SCAN_MODES } from '../../shared/constants';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/Dialog';
import { api, ApiError } from '../lib/api';
import { useConfig } from '../lib/config';
import { formatDuration, MODE_LABEL } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { useToast } from '../lib/toast';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { getWorkspaceKey, isKeyPersistent, maskKey, newWorkspaceKey, setWorkspaceKey } from '../lib/workspace';

function Section({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <section className="panel" aria-labelledby={id}>
      <h2 id={id} className="border-b border-line px-5 py-3.5 text-[15px] font-semibold">
        {title}
      </h2>
      <div className="space-y-4 p-5 text-sm">{children}</div>
    </section>
  );
}

export default function SettingsPage() {
  useDocumentTitle('Settings');
  const toast = useToast();
  const { config, refresh } = useConfig();
  const { prefs, setPref } = usePrefs();
  const [key, setKey] = useState(getWorkspaceKey);
  const [reveal, setReveal] = useState(false);
  const [importValue, setImportValue] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'delete' | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const ids = { ws: useId(), lim: useId(), pref: useId(), data: useId(), imp: useId() };
  const persistent = isKeyPersistent();

  const copyKey = async () => {
    try {
      await navigator.clipboard.writeText(key);
      toast('Workspace key copied. Treat it like a password.', 'success');
    } catch {
      toast('Copy was blocked by the browser. Reveal the key and copy it manually.', 'error');
    }
  };

  const applyImport = () => {
    if (!setWorkspaceKey(importValue)) {
      setImportError('That is not a valid workspace key (it should be 32 to 128 letters, numbers, - or _).');
      return;
    }
    setKey(importValue.trim());
    setImportValue('');
    setImportError(null);
    void refresh();
    toast('Workspace key replaced. History for that key is now available.', 'success');
  };

  const run = async (action: 'delete' | 'new') => {
    setBusy(true);
    try {
      if (action === 'delete') {
        const r = await api.deleteAll();
        toast(`Deleted ${r.deleted} ${r.deleted === 1 ? 'scan' : 'scans'}.`, 'success');
      } else {
        setKey(newWorkspaceKey());
        toast('A new workspace was created. Your previous history is no longer reachable from this browser.', 'info');
      }
      void refresh();
      setConfirm(null);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'That did not work.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-[14px] text-dim">Your workspace, FRISQ&apos;s free-tier limits and display preferences.</p>
      </header>

      <Section title="Workspace and privacy" id={ids.ws}>
        <p className="text-dim">
          FRISQ has no accounts. This browser holds a random workspace key; the server stores only a hash of it and shows your history only to requests that present the key. Clearing this site&apos;s data removes the key, so save it if you want to reopen your history later or on another device.
        </p>
        {!persistent && (
          <p role="alert" className="flex items-start gap-2 rounded-ctl border border-warn/40 bg-warn/10 p-3 text-warn">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            This browser blocked local storage, so the workspace key only lives until you close the tab. History will not persist.
          </p>
        )}
        <div>
          <p className="mb-1.5 text-xs font-medium text-faint">Workspace key (a secret, like a password)</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-ctl border border-line-strong bg-sunken px-3 py-2.5 font-mono text-[13px]" data-testid="workspace-key">
              {reveal ? key : maskKey(key)}
            </code>
            <Button size="sm" onClick={() => setReveal((r) => !r)} icon={reveal ? <EyeOff className="size-3.5" aria-hidden /> : <Eye className="size-3.5" aria-hidden />} aria-pressed={reveal}>
              {reveal ? 'Hide' : 'Reveal'}
            </Button>
            <Button size="sm" onClick={() => void copyKey()} icon={<Copy className="size-3.5" aria-hidden />}>
              Copy
            </Button>
          </div>
        </div>
        <div>
          <label htmlFor={ids.imp} className="mb-1.5 block text-xs font-medium text-faint">
            Use an existing workspace key
          </label>
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-0 flex-1">
              <input
                id={ids.imp}
                type="password"
                autoComplete="off"
                value={importValue}
                onChange={(e) => {
                  setImportValue(e.target.value);
                  setImportError(null);
                }}
                placeholder="Paste a key saved from another browser"
                aria-invalid={importError ? true : undefined}
                aria-describedby={importError ? `${ids.imp}-err` : undefined}
                className="min-h-10 w-full rounded-ctl border border-line-strong bg-sunken px-3 font-mono text-[13px] focus:border-accent focus:outline-none"
              />
              {importError && (
                <p id={`${ids.imp}-err`} role="alert" className="mt-1.5 text-[13px] text-bad">
                  {importError}
                </p>
              )}
            </div>
            <Button size="sm" onClick={applyImport} disabled={importValue.trim() === ''} icon={<KeyRound className="size-3.5" aria-hidden />}>
              Use key
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          <Button size="sm" variant="danger" onClick={() => setConfirm('new')}>
            Start a new workspace
          </Button>
          <Button size="sm" variant="danger" onClick={() => setConfirm('delete')} icon={<Trash2 className="size-3.5" aria-hidden />}>
            Delete all my scans
          </Button>
        </div>
        <div className="rounded-ctl border border-line bg-sunken p-3 text-[13px] text-dim">
          <p className="mb-1 font-medium text-fg">What FRISQ stores</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>The scanned URL, scan configuration, events, report and scores, for {config?.retentionDays ?? 30} days (max {config?.maxScansPerWorkspace ?? 40} scans per workspace).</li>
            <li>A SHA-256 hash of your workspace key (never the key itself).</li>
            <li>Daily scan counters keyed by hashed workspace and hashed network address, deleted after two days.</li>
          </ul>
        </div>
      </Section>

      <Section title="Free-tier limits" id={ids.lim}>
        <p className="text-dim">FRISQ runs on Cloudflare&apos;s free plan with no paid services. These limits keep it inside free quotas and stop scans safely instead of overspending.</p>
        {config ? (
          <>
            <dl className="grid gap-3 sm:grid-cols-3">
              <div className="panel-raised px-4 py-3">
                <dt className="text-xs text-faint">Your scans today</dt>
                <dd className="font-mono text-xl font-semibold tabular">{config.quota.scansToday}/{config.quota.dailyLimit}</dd>
              </div>
              <div className="panel-raised px-4 py-3">
                <dt className="text-xs text-faint">Shared budget left today</dt>
                <dd className="font-mono text-xl font-semibold tabular">{config.quota.globalRemaining}</dd>
              </div>
              <div className="panel-raised px-4 py-3">
                <dt className="text-xs text-faint">Active scans at once</dt>
                <dd className="font-mono text-xl font-semibold tabular">{config.maxConcurrent}</dd>
              </div>
            </dl>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[30rem] text-left text-[13px]">
                <caption className="sr-only">Per-scan limits by mode</caption>
                <thead className="text-xs text-faint">
                  <tr>
                    <th scope="col" className="py-2 pr-3 font-medium">Mode</th>
                    <th scope="col" className="px-3 py-2 font-medium">Pages</th>
                    <th scope="col" className="px-3 py-2 font-medium">Depth</th>
                    <th scope="col" className="px-3 py-2 font-medium">Requests</th>
                    <th scope="col" className="px-3 py-2 font-medium">Link checks</th>
                    <th scope="col" className="py-2 pl-3 font-medium">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-mono tabular">
                  {SCAN_MODES.map((m) => {
                    const l = config.modes[m] ?? MODE_LIMITS[m];
                    return (
                      <tr key={m}>
                        <th scope="row" className="py-2 pr-3 font-sans font-medium">{MODE_LABEL[m]}</th>
                        <td className="px-3 py-2">{l.maxPages}</td>
                        <td className="px-3 py-2">{l.maxDepth}</td>
                        <td className="px-3 py-2">{l.maxRequests}</td>
                        <td className="px-3 py-2">{l.maxLinkChecks}</td>
                        <td className="py-2 pl-3">{formatDuration(l.maxDurationSeconds * 1000)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-[13px] text-faint">
              Counters reset at {new Date(config.quota.resetsAt).toISOString().slice(11, 16)} UTC. Responses are capped at 1 MB per page, 8 s per request and 5 redirects. Scoring version {config.scoringVersion}.
              {config.devAllowOrigins.length > 0 && ' Development allow-list is active: scans of the listed local origins are permitted (never in production).'}
            </p>
          </>
        ) : (
          <div className="skeleton h-32 w-full" />
        )}
      </Section>

      <Section title="Display preferences" id={ids.pref}>
        <fieldset>
          <legend className="mb-2 font-medium">Terminal timestamps</legend>
          <div className="flex flex-wrap gap-2">
            {(['relative', 'clock'] as const).map((v) => (
              <label key={v} className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-ctl border px-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${prefs.terminalClock === v ? 'border-accent bg-accent/10' : 'border-line-strong text-dim'}`}>
                <input type="radio" name="clock" value={v} checked={prefs.terminalClock === v} onChange={() => setPref('terminalClock', v)} className="sr-only" />
                {prefs.terminalClock === v && <Check className="size-4 text-accent" aria-hidden />}
                {v === 'relative' ? 'Seconds since start' : 'Wall-clock time'}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex cursor-pointer items-center gap-3">
          <input type="checkbox" checked={prefs.autoFollow} onChange={(e) => setPref('autoFollow', e.target.checked)} className="size-4 accent-[var(--color-accent)]" />
          Follow new terminal output automatically
        </label>
        <p className="text-[13px] text-faint">Animations are minimised automatically when your system asks for reduced motion.</p>
      </Section>

      <ConfirmDialog
        open={confirm === 'delete'}
        title="Delete all your scans?"
        confirmLabel="Delete everything"
        tone="danger"
        busy={busy}
        onConfirm={() => void run('delete')}
        onCancel={() => setConfirm(null)}
      >
        <p>Every report and run log in this workspace is removed permanently. Running scans are left alone.</p>
      </ConfirmDialog>
      <ConfirmDialog open={confirm === 'new'} title="Start a new workspace?" confirmLabel="Create new workspace" tone="danger" busy={busy} onConfirm={() => void run('new')} onCancel={() => setConfirm(null)}>
        <p>This browser gets a fresh key and an empty history. Your previous history stays on the server for its retention period but can only be opened with the old key, so copy it first if you want it back.</p>
      </ConfirmDialog>
    </div>
  );
}
