import type { AdvanceResponse, ApiErrorBody, CompareResponse, ConfigResponse, CreateScanResponse, EventsResponse, ListScansResponse, ReportResponse, ScanResponse } from '../../shared/api';
import type { ScanMode } from '../../shared/constants';
import { getWorkspaceKey } from './workspace';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
  /** True for failures that are worth retrying (network down, server hiccup). */
  get transient(): boolean {
    return this.status === 0 || this.status === 502 || this.status === 503 || this.status === 504;
  }
}

async function request<T>(method: string, path: string, opts: { body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: { authorization: `Bearer ${getWorkspaceKey()}`, ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
      cache: 'no-store',
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new ApiError(0, 'network_error', 'Cannot reach the FRISQ server. Check your connection.');
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) {
    const err = (data as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, err?.code ?? `http_${res.status}`, err?.message ?? `The server answered with HTTP ${res.status}.`, err?.details);
  }
  return data as T;
}

export const api = {
  config: (signal?: AbortSignal) => request<ConfigResponse>('GET', '/api/config', { ...(signal ? { signal } : {}) }),
  listScans: (signal?: AbortSignal) => request<ListScansResponse>('GET', '/api/scans', { ...(signal ? { signal } : {}) }),
  createScan: (input: { url: string; mode: ScanMode; baselineScanId?: string }) => request<CreateScanResponse>('POST', '/api/scans', { body: input }),
  getScan: (id: string, signal?: AbortSignal) => request<ScanResponse>('GET', `/api/scans/${id}`, { ...(signal ? { signal } : {}) }),
  advance: (id: string, after: number, signal?: AbortSignal) => request<AdvanceResponse>('POST', `/api/scans/${id}/advance?after=${after}`, { ...(signal ? { signal } : {}) }),
  events: (id: string, after: number, signal?: AbortSignal) => request<EventsResponse>('GET', `/api/scans/${id}/events?after=${after}`, { ...(signal ? { signal } : {}) }),
  report: (id: string, signal?: AbortSignal) => request<ReportResponse>('GET', `/api/scans/${id}/report`, { ...(signal ? { signal } : {}) }),
  cancel: (id: string) => request<ScanResponse>('POST', `/api/scans/${id}/cancel`),
  deleteScan: (id: string) => request<{ deleted: boolean }>('DELETE', `/api/scans/${id}`),
  deleteAll: () => request<{ deleted: number }>('DELETE', '/api/scans'),
  compare: (baselineId: string, currentId: string, signal?: AbortSignal) => request<CompareResponse>('GET', `/api/scans/${baselineId}/compare/${currentId}`, { ...(signal ? { signal } : {}) }),
};
