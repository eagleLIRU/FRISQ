
import { Fragment, type ReactNode } from 'react';

export function DrillGroups<T>({items, group, render}: {
  items:T[];
  group:(item:T)=>string;
  render:(item:T,index:number)=>ReactNode
}) {
  const groups = new Map<string,T[]>();

  for (const item of items) {
    const label = group(item);
    const rows = groups.get(label) ?? [];
    rows.push(item);
    groups.set(label,rows);
  }

  if (!items.length) return null;

  return <div className="space-y-3">
    {[...groups].map(([label,rows])=>
      <details key={label} open className="panel p-3">
        <summary className="cursor-pointer font-semibold text-accent">
          {label} ({rows.length})
        </summary>
        <div className="mt-3 space-y-2">
          {rows.map((item,index)=>
            <Fragment key={index}>{render(item,index)}</Fragment>
          )}
        </div>
      </details>
    )}
  </div>;
}
