import { useEffect } from 'react';

export function useDocumentTitle(title: string): void {
  useEffect(() => {
    const previous = document.title;
    document.title = title ? `${title} · FRISQ` : 'FRISQ: Scan. Fix. Detect.';
    return () => {
      document.title = previous;
    };
  }, [title]);
}
