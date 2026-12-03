import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from './Button';
import { PixelIcon } from './win95/PixelIcon';

interface Props {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Modal confirmation built on the native <dialog>: focus trapping, Esc and backdrop semantics come from the platform. Drawn as a Windows 95 message box. */
export function ConfirmDialog({ open, title, children, confirmLabel, tone = 'primary', busy, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onCancel();
      }}
      aria-labelledby="dialog-title"
      className="w95-dialog m-auto w-[min(28rem,calc(100vw-2rem))] p-0 text-fg"
    >
      <div className="w95-title">
        <img src="/frisq-blue.png" alt="" width={16} height={16} className="w95-pixel" aria-hidden="true" />
        <h2 id="dialog-title" className="w95-title-text m-0 text-sm font-bold">
          {title}
        </h2>
      </div>
      <div className="flex gap-4 p-5">
        <PixelIcon name={tone === 'danger' ? 'warn' : 'info'} size={32} />
        <div className="min-w-0 flex-1 text-sm">{children}</div>
      </div>
      <div className="flex justify-center gap-2 px-5 pb-4">
        <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={busy} className="min-w-24">
          {confirmLabel}
        </Button>
        <Button onClick={onCancel} className="min-w-24">
          Cancel
        </Button>
      </div>
    </dialog>
  );
}
