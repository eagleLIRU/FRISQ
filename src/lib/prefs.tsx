import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export interface Prefs {
  /** Terminal timestamps: seconds since the first event, or wall-clock time. */
  terminalClock: 'relative' | 'clock';
  /** Follow new terminal output automatically. */
  autoFollow: boolean;
}

const DEFAULTS: Prefs = { terminalClock: 'relative', autoFollow: true };
const KEY = 'webdoc.prefs.v1';

function load(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const p = JSON.parse(raw) as Partial<Prefs>;
    return {
      terminalClock: p.terminalClock === 'clock' ? 'clock' : 'relative',
      autoFollow: p.autoFollow !== false,
    };
  } catch {
    return DEFAULTS;
  }
}

interface Ctx {
  prefs: Prefs;
  setPref: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void;
}
const PrefsContext = createContext<Ctx | null>(null);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(load);
  const setPref = useCallback<Ctx['setPref']>((key, value) => {
    setPrefs((p) => {
      const next = { ...p, [key]: value };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* preference stays in memory for this session */
      }
      return next;
    });
  }, []);
  const value = useMemo(() => ({ prefs, setPref }), [prefs, setPref]);
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): Ctx {
  const c = useContext(PrefsContext);
  if (!c) throw new Error('usePrefs must be used inside PrefsProvider');
  return c;
}
