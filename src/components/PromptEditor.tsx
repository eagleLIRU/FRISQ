import { useMemo, useRef, type ReactNode } from 'react';

/** Syntax-colours Markdown for the prompt editor. Monospace + equal advance widths keep it aligned with the textarea. */
function highlightInline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)/g;
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(text.slice(last, idx));
    if (m[1]) out.push(<span key={`${keyBase}-${i++}`} className="syn-str">{m[1]}</span>);
    else out.push(<span key={`${keyBase}-${i++}`} className="font-semibold text-fg">{m[2]}</span>);
    last = idx + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function highlightMarkdown(src: string): ReactNode[] {
  const lines = src.split('\n');
  const nodes: ReactNode[] = [];
  let fence: string | null = null;
  lines.forEach((line, i) => {
    const key = `l${i}`;
    let node: ReactNode;
    const f = /^(`{3,})/.exec(line);
    if (fence) {
      if (f && f[1] && f[1].length >= fence.length && line.trim() === f[1]) {
        fence = null;
        node = <span className="syn-com">{line}</span>;
      } else node = <span className="text-syn-orange">{line}</span>;
    } else if (f) {
      fence = f[1] ?? null;
      node = <span className="syn-com">{line}</span>;
    } else if (/^#{1}\s/.test(line)) node = <span className="font-semibold text-accent">{line}</span>;
    else if (/^##\s/.test(line)) node = <span className="font-semibold text-syn-violet">{line}</span>;
    else if (/^###\s/.test(line)) node = <span className="font-semibold text-syn-cyan">{line}</span>;
    else if (/^>\s?/.test(line)) node = <span className="syn-com italic">{line}</span>;
    else {
      const bullet = /^(\s*)([-*]|\d+\.)(\s+)(\[[ x]\]\s+)?(.*)$/.exec(line);
      if (bullet) {
        node = (
          <>
            {bullet[1]}
            <span className="text-syn-pink">{bullet[2]}</span>
            {bullet[3]}
            {bullet[4] && <span className="syn-num">{bullet[4]}</span>}
            {highlightInline(bullet[5] ?? '', key)}
          </>
        );
      } else node = <>{highlightInline(line, key)}</>;
    }
    nodes.push(<span key={key}>{node}</span>);
    nodes.push('\n');
  });
  return nodes;
}

interface Props {
  value: string;
  onChange: (v: string) => void;
  labelledBy?: string;
  className?: string;
}

/**
 * A plain <textarea> sitting transparently over a highlighted <pre>. The wrapper scrolls (not the textarea), so
 * wrapping and scrolling stay perfectly in sync and the native caret, selection, undo and IME all keep working.
 */
export function PromptEditor({ value, onChange, labelledBy, className = '' }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const highlighted = useMemo(() => highlightMarkdown(value), [value]);
  const shared = 'whitespace-pre-wrap break-words [overflow-wrap:anywhere] px-4 py-3 font-mono text-[13px] leading-[1.65] [tab-size:2]';
  return (
    <div className={`relative overflow-auto rounded-b-panel bg-sunken ${className}`} onClick={() => ref.current?.focus()}>
      <div className="relative min-h-full">
        <pre aria-hidden className={`pointer-events-none m-0 min-h-full text-dim ${shared}`}>
          {highlighted}
          {'\n'}
        </pre>
        <textarea
          ref={ref}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-labelledby={labelledBy}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="soft"
          data-testid="prompt-editor"
          className={`absolute inset-0 h-full w-full resize-none overflow-hidden border-0 bg-transparent text-transparent caret-[var(--color-accent)] outline-none selection:bg-accent/30 ${shared}`}
        />
      </div>
    </div>
  );
}
