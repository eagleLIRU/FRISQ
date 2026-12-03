import { useTypewriter } from '../../lib/useTypewriter';

/**
 * A heading that types itself out with a blinking block cursor. The accessible name is the full text from the first
 * paint, and people who prefer reduced motion get the finished text at once.
 */
export function TypedHeading({ text, className = '', base = 55, as: Tag = 'h1' }: { text: string; className?: string; base?: number; as?: 'h1' | 'h2' }) {
  const typed = useTypewriter(text, { base });
  return (
    <Tag className={`w95-typed ${className}`} aria-label={text}>
      <span aria-hidden="true">
        {typed.shown}
        <span className="w95-caret" />
      </span>
    </Tag>
  );
}

/** A panel's title bar: solid navy, small caps-free text, optional trailing control. */
export function PanelTitle({ id, children, right }: { id?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="w95-title is-small">
      <h2 id={id} className="w95-title-text m-0 text-xs font-bold">
        {children}
      </h2>
      {right}
    </div>
  );
}
