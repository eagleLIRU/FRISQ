import type { PageSummary } from '../../../shared/types';
import { formatBytes, formatDuration, pathOf } from '../../lib/format';
import { Tag } from '../Badges';

function statusTone(p: PageSummary): string {
  if (p.status === 0) return 'text-bad';
  if (p.status >= 400) return 'text-bad';
  if (p.status >= 300) return 'text-warn';
  return 'text-ok';
}

export function PagesTab({ pages }: { pages: PageSummary[] }) {
  if (pages.length === 0) return <div className="panel p-6 text-sm text-dim">No pages were fetched.</div>;
  return (
    <div className="panel overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <caption className="sr-only">Pages examined during the scan</caption>
          <thead className="border-b border-line bg-sunken text-xs text-faint">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-medium">URL</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Title</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">Words</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">Time</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Issues</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {pages.map((p) => (
              <tr key={p.url + p.depth} className="align-top hover:bg-raised/40">
                <td className="max-w-[20rem] px-4 py-2.5">
                  <span className="block break-all font-mono text-[12.5px]" title={p.finalUrl}>
                    {pathOf(p.finalUrl)}
                  </span>
                  <span className="mt-0.5 flex flex-wrap gap-1.5 text-xs text-faint">
                    <span>depth {p.depth}</span>
                    {p.finalUrl !== p.url && <Tag>redirected</Tag>}
                    {p.note && <span className="text-dim">{p.note}</span>}
                  </span>
                </td>
                <td className={`px-3 py-2.5 font-mono text-[12.5px] tabular ${statusTone(p)}`}>{p.status || 'error'}</td>
                <td className="max-w-[16rem] px-3 py-2.5 text-dim">
                  <span className="line-clamp-2 break-words">{p.ok && p.isHtml ? (p.title ?? 'No title') : ''}</span>
                </td>
                <td className="px-3 py-2.5 text-right font-mono text-[12.5px] tabular text-dim">{p.isHtml ? p.words : '-'}</td>
                <td className="px-3 py-2.5 text-right font-mono text-[12.5px] tabular text-dim" title={formatBytes(p.bytes)}>
                  {p.elapsedMs ? formatDuration(p.elapsedMs) : '-'}
                </td>
                <td className={`px-4 py-2.5 text-right font-mono text-[12.5px] tabular ${p.issues ? 'text-warn' : 'text-faint'}`}>{p.issues}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
