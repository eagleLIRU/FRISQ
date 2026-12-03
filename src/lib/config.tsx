import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ConfigResponse } from '../../shared/api';
import { api, ApiError } from './api';

interface Ctx {
  config: ConfigResponse | null;
  error: ApiError | null;
  refresh: () => Promise<void>;
}
const ConfigContext = createContext<Ctx | null>(null);

/** Server limits, today's quota and the dev allow-list. Refreshed after each scan starts. */
export function ConfigProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const refresh = useCallback(async () => {
    try {
      setConfig(await api.config());
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, 'network_error', 'Cannot reach the FRISQ server.'));
    }
  }, []);

  useEffect(() => {
    const ctl = new AbortController();
    api
      .config(ctl.signal)
      .then((c) => {
        setConfig(c);
        setError(null);
      })
      .catch((e) => {
        if (ctl.signal.aborted) return;
        setError(e instanceof ApiError ? e : new ApiError(0, 'network_error', 'Cannot reach the FRISQ server.'));
      });
    return () => ctl.abort();
  }, []);

  const value = useMemo(() => ({ config, error, refresh }), [config, error, refresh]);
  return <ConfigContext.Provider value={value}>{children}</ConfigContext.Provider>;
}

export function useConfig(): Ctx {
  const c = useContext(ConfigContext);
  if (!c) throw new Error('useConfig must be used inside ConfigProvider');
  return c;
}
