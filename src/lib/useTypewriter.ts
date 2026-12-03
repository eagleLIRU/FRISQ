import { useEffect, useState, useSyncExternalStore } from 'react';

const QUERY = '(prefers-reduced-motion: reduce)';

function subscribe(onChange: () => void): () => void {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}

/**
 * Types `text` one character at a time with a slightly uneven rhythm (like a real keyboard).
 * Visitors who prefer reduced motion get the full text at once. `enabled` lets a second line wait for the first.
 */
export function useTypewriter(text: string, { enabled = true, base = 40 }: { enabled?: boolean; base?: number } = {}): { shown: string; done: boolean } {
  const reduced = usePrefersReducedMotion();
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (reduced || !enabled) return;
    let i = 0;
    let timer = 0;
    const tick = (): void => {
      i += 1;
      setCount(i);
      if (i < text.length) timer = window.setTimeout(tick, base + (text.charCodeAt(i) % 5) * Math.ceil(base / 3));
    };
    timer = window.setTimeout(tick, 350);
    return () => window.clearTimeout(timer);
  }, [text, enabled, base, reduced]);

  const n = reduced ? text.length : Math.min(count, text.length);
  return { shown: text.slice(0, n), done: n >= text.length };
}
