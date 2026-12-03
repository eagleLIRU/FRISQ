import type { ReactNode } from 'react';

export function EmptyState({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-10 text-center">
      <div className="w95-sunk grid size-12 place-items-center">{icon}</div>
      <h3 className="text-[15px] font-bold">{title}</h3>
      {children && <div className="max-w-sm text-sm text-dim">{children}</div>}
      {action}
    </div>
  );
}

/** An error message box: warning icon beside the explanation. */
export function ErrorNotice({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div role="alert" className="panel flex flex-col gap-2 p-4 text-sm">
      <p className="font-bold text-bad">{title}</p>
      <div className="text-dim">{children}</div>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}
