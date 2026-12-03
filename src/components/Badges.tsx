import { Ban, CircleCheck, CircleDashed, CircleX, Clock, Loader2, Minus, OctagonAlert, PauseCircle, TriangleAlert, Info, CircleAlert } from './win95/icons';
import type { ReactNode } from 'react';
import type { CheckStatus, ScanStatus, Severity } from '../../shared/types';
import { SEVERITY_LABEL, STATUS_LABEL } from '../lib/format';

const SEV_CLASS: Record<Severity, string> = {
  critical: 'text-bad font-bold',
  high: 'text-bad',
  medium: 'text-warn',
  low: 'text-accent',
  info: 'text-dim',
};
const SEV_ICON: Record<Severity, ReactNode> = {
  critical: <OctagonAlert className="size-3.5" aria-hidden />,
  high: <TriangleAlert className="size-3.5" aria-hidden />,
  medium: <CircleAlert className="size-3.5" aria-hidden />,
  low: <Info className="size-3.5" aria-hidden />,
  info: <Info className="size-3.5" aria-hidden />,
};

export function SeverityBadge({ severity, className = '' }: { severity: Severity; className?: string }) {
  return (
    <span className={`w95-tag ${SEV_CLASS[severity]} ${className}`}>
      {SEV_ICON[severity]}
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

const STATUS_CLASS: Record<ScanStatus, string> = {
  queued: 'text-dim',
  running: 'text-accent',
  completed: 'text-ok',
  partial: 'text-warn',
  failed: 'text-bad',
  cancelled: 'text-dim',
  interrupted: 'text-warn',
};
const STATUS_ICON: Record<ScanStatus, ReactNode> = {
  queued: <Clock className="size-3.5" aria-hidden />,
  running: <Loader2 className="size-3.5 animate-spin" aria-hidden />,
  completed: <CircleCheck className="size-3.5" aria-hidden />,
  partial: <TriangleAlert className="size-3.5" aria-hidden />,
  failed: <CircleX className="size-3.5" aria-hidden />,
  cancelled: <Ban className="size-3.5" aria-hidden />,
  interrupted: <PauseCircle className="size-3.5" aria-hidden />,
};

export function ScanStatusBadge({ status: rawStatus, stale = false, className = '' }: { status: ScanStatus; stale?: boolean; className?: string }) {
  // A scan nobody has advanced for longer than the resume window is shown as interrupted.
  const status: ScanStatus = stale && (rawStatus === 'running' || rawStatus === 'queued') ? 'interrupted' : rawStatus;
  return (
    <span className={`w95-tag ${STATUS_CLASS[status]} ${className}`}>
      {STATUS_ICON[status]}
      {STATUS_LABEL[status]}
    </span>
  );
}

const CHECK_LABEL: Record<CheckStatus, string> = { passed: 'Passed', failed: 'Failed', warning: 'Warning', not_tested: 'Not tested', not_applicable: 'Not applicable' };

export function CheckStatusIcon({ status, className = 'size-4' }: { status: CheckStatus; className?: string }) {
  const label = CHECK_LABEL[status];
  switch (status) {
    case 'passed':
      return <CircleCheck className={className} aria-label={label} role="img" />;
    case 'failed':
      return <CircleX className={className} aria-label={label} role="img" />;
    case 'warning':
      return <TriangleAlert className={className} aria-label={label} role="img" />;
    case 'not_tested':
      return <CircleDashed className={className} aria-label={label} role="img" />;
    default:
      return <Minus className={`${className} text-faint`} aria-label={label} role="img" />;
  }
}

export const checkStatusLabel = (s: CheckStatus): string => CHECK_LABEL[s];

export function Tag({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`w95-tag font-mono text-dim ${className}`}>{children}</span>;
}
