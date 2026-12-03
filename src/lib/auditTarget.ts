import type { Environment, StartInput, TargetKind } from './localApi';

export type AuditTargetMode = TargetKind | 'online';
export const SOURCE_TOOLS = ['frisq','gitleaks-dir','gitleaks-git','semgrep','trivy'];
export const RUNTIME_TOOLS = ['zap','playwright','playwright-journeys'];

/** Repair only an omitted scheme colon; never guess or change the hostname. */
export function repairOriginText(value: string): string {
  return value.trim().replace(/^(https?)\/\//i, '$1://');
}
export function validateAuditOrigin(value: string, online: boolean, required: boolean): string {
  const text = repairOriginText(value);
  const subject = online ? 'Online application URL' : 'Running application origin';
  const example = online ? 'https://example.com' : 'http://127.0.0.1:3000';
  if (!text && !required) return '';
  if (text.length > 2048 || !/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(text)) {
    throw new Error(`${subject}: enter only the address and optional port, such as ${example}, without credentials, page paths, queries or fragments.`);
  }
  let url: URL;
  try { url = new URL(text); } catch { throw new Error(`${subject}: enter a valid address such as ${example}.`); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${subject}: enter only the address and optional port, without credentials, page paths, queries or fragments.`);
  }
  if (online && url.protocol !== 'https:') throw new Error(`${subject}: use HTTPS.`);
  if (url.protocol === 'http:' && !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?\/?$/i.test(text)) throw new Error(`${subject}: use HTTPS for non-local targets.`);
  // Keep the authorised host spelling; the Python service independently canonicalises it.
  return text.replace(/\/$/, '');
}
export function targetKind(mode: AuditTargetMode): TargetKind { return mode === 'online' ? 'runtime' : mode; }
export function applicableTools(mode: AuditTargetMode, environment: Environment, origin: string, sourceFolder: string): string[] {
  const kind = targetKind(mode);
  const source = kind !== 'runtime' || (mode === 'runtime' && !!sourceFolder.trim());
  const runtime = !!origin.trim() && environment !== 'production';
  return [...(source ? SOURCE_TOOLS : []), ...(runtime ? RUNTIME_TOOLS : [])];
}
export function savedTargetMode(kind: TargetKind, config: Record<string, unknown>): AuditTargetMode {
  const mode = config.target_mode;
  if (mode === 'online' && kind === 'runtime') return mode;
  if (mode === 'runtime' && (kind === 'runtime' || kind === 'folder')) return mode;
  if (mode === kind) return kind;
  // Old saved configurations lacked target_mode. Only infer online from explicit public discovery
  // or a remote HTTPS staging/production address; keep loopback runtimes local.
  if (kind === 'runtime') {
    if (config.public_discovery_enabled === true) return 'online';
    if (config.environment === 'staging' || config.environment === 'production') {
      try {
        const url = new URL(String(config.origin ?? ''));
        if (url.protocol === 'https:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) return 'online';
      } catch { /* Preserve legacy runtime mode when the saved origin is unavailable. */ }
    }
  }
  return kind;
}
export function buildAuditTarget(input: { mode: AuditTargetMode; target: string; origin: string; sourceFolder: string; environment: Environment; selected: string[]; intelligence: boolean }): Pick<StartInput, 'kind'|'target'|'origin'|'environment'|'tools'> & {publicDiscovery: boolean} {
  const { mode, environment, intelligence } = input;
  const kind = targetKind(mode);
  const target = input.target.trim();
  if (!target) throw new Error(mode === 'online' ? 'Enter an online application URL.' : kind === 'runtime' ? 'Enter a running application origin.' : kind === 'registered' ? 'Select a saved project.' : 'Enter a project target.');
  if (kind === 'registered') return {kind,target,origin:'',environment,tools:input.selected,publicDiscovery:false};
  if (mode === 'online' && environment === 'local') throw new Error('Online applications require production or authorised staging.');
  const origin = validateAuditOrigin(kind === 'runtime' ? target : input.origin, mode === 'online', kind === 'runtime');
  const hybrid = mode === 'runtime' && !!input.sourceFolder.trim();
  const tools = [...new Set(input.selected)].filter(tool => applicableTools(mode, environment, origin, input.sourceFolder).includes(tool));
  if (!tools.length && !intelligence) throw new Error('Select at least one applicable check or enable application discovery.');
  return {kind:hybrid ? 'folder' : kind,target:hybrid ? input.sourceFolder.trim() : kind === 'runtime' ? origin : target,origin,environment,tools,publicDiscovery:mode === 'online' && environment === 'production' && intelligence};
}
