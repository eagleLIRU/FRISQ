import { useCallback, useState } from 'react';

const key = (scanId: string): string => `webdoc.selection.${scanId}`;

function load(scanId: string): string[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(key(scanId)) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Selected finding ids for one scan, kept in sessionStorage so the results page and the Fix Studio share it. */
export function useSelection(scanId: string) {
  const [selected, setSelected] = useState<string[]>(() => load(scanId));

  const commit = useCallback(
    (next: string[]) => {
      setSelected(next);
      try {
        sessionStorage.setItem(key(scanId), JSON.stringify(next));
      } catch {
        /* selection still works in memory */
      }
    },
    [scanId],
  );

  const toggle = useCallback((id: string) => commit(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]), [selected, commit]);
  const set = useCallback((ids: string[]) => commit([...new Set(ids)]), [commit]);
  const clear = useCallback(() => commit([]), [commit]);
  return { selected, toggle, set, clear };
}
