import type { ScanMode } from '../../shared/constants';
import type { ScanStatus, Severity } from '../../shared/types';

export { formatBytes, formatDuration, pathOf, plural } from '../../shared/text';

export const MODE_LABEL: Record<ScanMode, string> = { quick: 'Quick Scan', deep: 'Deep Scan', ai: 'AI Visibility Scan' };
export const MODE_SHORT: Record<ScanMode, string> = { quick: 'Quick', deep: 'Deep', ai: 'AI Visibility' };

export const STATUS_LABEL: Record<ScanStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  completed: 'Completed',
  partial: 'Partial',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
};

export const SEVERITY_LABEL: Record<Severity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', info: 'Info' };

export function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function timeAgo(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function clockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour12: false });
}

export function relSeconds(ts: number, start: number): string {
  return `+${Math.max(0, (ts - start) / 1000).toFixed(2)}s`;
}

export function hostOfUrl(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
