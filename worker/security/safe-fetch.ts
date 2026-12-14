import { HTTP_LIMITS } from '../../shared/constants.js';
import { isIpLiteral, isPublicIp } from './ip.js';
import { validateTargetUrl, type UrlErrorCode } from './url.js';

export type SafeFetchErrorCode =
  | 'blocked_target'
  | 'invalid_url'
  | 'too_many_redirects'
  | 'redirect_loop'
  | 'bad_redirect'
  | 'timeout'
  | 'network_error'
  | 'dns_not_found'
  | 'dns_unavailable'
  | 'budget_exhausted';

export interface RedirectHop {
  from: string;
  to: string;
  status: number;
}

export class SafeFetchError extends Error {
  readonly code: SafeFetchErrorCode;
  readonly hops: RedirectHop[];
  constructor(code: SafeFetchErrorCode, message: string, hops: RedirectHop[] = []) {
    super(message);
    this.name = 'SafeFetchError';
    this.code = code;
    this.hops = hops;
  }
}

/** Counts outbound subrequests (DNS lookups, redirect hops and fetches all count). */
export class RequestBudget {
  used = 0;
  constructor(readonly max: number) {}
  get remaining(): number {
    return Math.max(0, this.max - this.used);
  }
  consume(): void {
    if (this.used >= this.max) throw new SafeFetchError('budget_exhausted', 'Request budget for this step is exhausted.');
    this.used += 1;
  }
}

export type Resolver = (hostname: string, type: 'A' | 'AAAA') => Promise<string[]>;

export interface SafeFetchDeps {
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  resolver: Resolver;
  /** Exact origins allowed even when private (DEV_ALLOW_ORIGINS). Empty in production. */
  allowOrigins: readonly string[];
  budget: RequestBudget;
  /** Per-invocation memo of host validations so each host costs one DNS round per step. */
  hostChecks: Map<string, Promise<string[]>>;
}

export interface SafeFetchOptions {
  method?: 'GET' | 'HEAD';
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  accept?: string;
  /** GET but never read the body (used for link checks where only the status matters). */
  skipBody?: boolean;
}

export interface SafeFetchResult {
  requestedUrl: string;
  finalUrl: string;
  status: number;
  headers: Record<string, string>;
  contentType: string;
  body: string;
  bytes: number;
  truncated: boolean;
  bodySkipped?: 'head' | 'not_text';
  hops: RedirectHop[];
  elapsedMs: number;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const BLOCKED_CODES: ReadonlySet<UrlErrorCode> = new Set([
  'unsupported_scheme', 'credentials_not_allowed', 'port_not_allowed', 'private_address', 'blocked_hostname',
]);

async function checkHost(host: string, deps: SafeFetchDeps): Promise<string[]> {
  if (isIpLiteral(host)) {
    if (!isPublicIp(host)) throw new SafeFetchError('blocked_target', 'Target is a private or reserved IP address.');
    return [host];
  }
  const [a, aaaa] = await Promise.all([deps.resolver(host, 'A'), deps.resolver(host, 'AAAA')]);
  const addresses = [...a, ...aaaa];
  if (addresses.length === 0) throw new SafeFetchError('dns_not_found', `No DNS records found for ${host}.`);
  if (!addresses.every((ip) => isPublicIp(ip))) {
    throw new SafeFetchError('blocked_target', `${host} resolves to a private or reserved address.`);
  }
  return addresses;
}

/** Validates that every address a hostname resolves to is public and returns them. Memoised per `deps`. */
export function assertPublicHost(host: string, deps: SafeFetchDeps): Promise<string[]> {
  const existing = deps.hostChecks.get(host);
  if (existing) return existing;
  const p = checkHost(host, deps);
  deps.hostChecks.set(host, p);
  return p;
}

const isTextual = (contentType: string): boolean =>
  contentType === '' ||
  /^text\//i.test(contentType) ||
  /^application\/(xhtml\+xml|xml|json|ld\+json|rss\+xml|atom\+xml|javascript|x-javascript)/i.test(contentType) ||
  /\+(xml|json)(;|$)/i.test(contentType);

function decoderFor(contentType: string): TextDecoder {
  const m = /charset=["']?([\w-]+)/i.exec(contentType);
  if (m?.[1]) {
    try {
      return new TextDecoder(m[1]);
    } catch {
      /* unknown label: fall through to UTF-8 */
    }
  }
  return new TextDecoder('utf-8');
}

async function readCapped(res: Response, maxBytes: number, contentType: string): Promise<{ text: string; bytes: number; truncated: boolean }> {
  if (!res.body) return { text: '', bytes: 0, truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    if (total + value.length > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - total));
      total = maxBytes;
      truncated = true;
      void reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    total += value.length;
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.length;
  }
  return { text: decoderFor(contentType).decode(buf), bytes: total, truncated };
}

function headersToObject(h: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  h.forEach((v, k) => {
    out[k.toLowerCase()] = v;
  });
  return out;
}

const isAbort = (e: unknown): boolean => e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError');

/**
 * The only way FRISQ touches a third-party site. Validates the destination (URL shape, IP literal,
 * DNS answers) before every request, follows redirects manually and re-validates each hop,
 * enforces a single deadline for headers+body, and never buffers more than `maxBytes`.
 */
export async function safeFetch(rawUrl: string, opts: SafeFetchOptions, deps: SafeFetchDeps): Promise<SafeFetchResult> {
  const method = opts.method ?? 'GET';
  const timeoutMs = opts.timeoutMs ?? HTTP_LIMITS.timeoutMs;
  const maxBytes = opts.maxBytes ?? HTTP_LIMITS.maxHtmlBytes;
  const maxRedirects = opts.maxRedirects ?? HTTP_LIMITS.maxRedirects;
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const hops: RedirectHop[] = [];
  const seen = new Set<string>();

  try {
    let current = rawUrl;
    for (;;) {
      const v = validateTargetUrl(current, { allowOrigins: deps.allowOrigins });
      if (v.ok === false) {
        throw new SafeFetchError(BLOCKED_CODES.has(v.code) ? 'blocked_target' : 'invalid_url', v.message, hops);
      }
      if (seen.has(v.normalized)) throw new SafeFetchError('redirect_loop', 'Redirect loop detected.', hops);
      seen.add(v.normalized);
      if (!v.devAllowed) await assertPublicHost(v.host, deps);

      deps.budget.consume();
      let res: Response;
      try {
        res = await deps.fetch(v.normalized, {
          method,
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'user-agent': HTTP_LIMITS.userAgent,
            accept: opts.accept ?? 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5',
            'accept-language': 'en',
          },
        });
      } catch (e) {
        if (isAbort(e) || controller.signal.aborted) throw new SafeFetchError('timeout', `Request timed out after ${timeoutMs} ms.`, hops);
        // The connection-pinned fetch refuses a host at connect time if DNS now points somewhere private (rebinding).
        if (e instanceof SafeFetchError) throw new SafeFetchError(e.code, e.message, hops);
        throw new SafeFetchError('network_error', e instanceof Error ? e.message : 'Network error', hops);
      }

      if (REDIRECT_STATUSES.has(res.status)) {
        const location = res.headers.get('location');
        if (location) {
          void res.body?.cancel().catch(() => undefined);
          if (hops.length >= maxRedirects) throw new SafeFetchError('too_many_redirects', `More than ${maxRedirects} redirects.`, hops);
          let next: string;
          try {
            next = new URL(location, v.normalized).href;
          } catch {
            throw new SafeFetchError('bad_redirect', 'Redirect Location header is not a valid URL.', hops);
          }
          hops.push({ from: v.normalized, to: next, status: res.status });
          current = next;
          continue;
        }
      }

      const headers = headersToObject(res.headers);
      const contentType = headers['content-type'] ?? '';
      let body = '';
      let bytes = 0;
      let truncated = false;
      let bodySkipped: SafeFetchResult['bodySkipped'];
      if (method === 'HEAD' || opts.skipBody) {
        bodySkipped = 'head';
        void res.body?.cancel().catch(() => undefined);
      } else if (!isTextual(contentType)) {
        bodySkipped = 'not_text';
        void res.body?.cancel().catch(() => undefined);
      } else {
        try {
          const r = await readCapped(res, maxBytes, contentType);
          body = r.text;
          bytes = r.bytes;
          truncated = r.truncated;
        } catch (e) {
          if (isAbort(e) || controller.signal.aborted) throw new SafeFetchError('timeout', `Response timed out after ${timeoutMs} ms.`, hops);
          throw new SafeFetchError('network_error', e instanceof Error ? e.message : 'Failed while reading response', hops);
        }
      }
      return {
        requestedUrl: rawUrl,
        finalUrl: v.normalized,
        status: res.status,
        headers,
        contentType,
        body,
        bytes,
        truncated,
        ...(bodySkipped ? { bodySkipped } : {}),
        hops,
        elapsedMs: Date.now() - started,
      };
    }
  } finally {
    clearTimeout(timer);
  }
}
