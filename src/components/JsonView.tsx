import type { ReactNode } from 'react';

const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

/** Pretty-printed, syntax-coloured JSON built from React text nodes only (never raw HTML). */
export function JsonView({ value, className = '' }: { value: unknown; className?: string }) {
  const text = JSON.stringify(value, null, 2) ?? '';
  const nodes: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(TOKEN)) {
    const idx = m.index ?? 0;
    if (idx > last) nodes.push(text.slice(last, idx));
    if (m[1]) {
      if (m[2]) {
        nodes.push(<span key={i++} className="syn-key">{m[1]}</span>);
        nodes.push(m[2]);
      } else nodes.push(<span key={i++} className="syn-str">{m[1]}</span>);
    } else if (m[3]) nodes.push(<span key={i++} className="syn-key">{m[3]}</span>);
    else nodes.push(<span key={i++} className="syn-num">{m[0]}</span>);
    last = idx + m[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return <pre className={`overflow-x-auto whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-dim ${className}`}>{nodes}</pre>;
}
