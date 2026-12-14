import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { Readable, pipeline } from 'node:stream';
import zlib from 'node:zlib';
import { isPublicIp } from './ip.js';
import { SafeFetchError } from './safe-fetch.js';

/**
 * Connection-pinned fetch for the Node.js runtime (Vercel Functions).
 *
 * safeFetch already checks every DNS answer before it connects, but the global fetch() resolves the hostname again on
 * its own, so a hostile DNS server could answer "public" to the check and "private" to the connection (DNS rebinding).
 * This adapter closes that gap without any third-party service: Node's HTTP client calls our `lookup` for the actual
 * connection, and the socket is opened only to an address we have just verified as public. The IP that is checked is
 * the IP that is used. TLS certificate validation and SNI still use the hostname.
 *
 * Exact origins in `allowOrigins` (DEV_ALLOW_ORIGINS, never set in production) skip the address check so local test
 * fixtures on loopback keep working.
 */

type LookupAll = (hostname: string, cb: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void) => void;

export interface PinnedFetchOptions {
  allowOrigins?: readonly string[];
  /** Injectable for tests. Defaults to the operating system resolver (dns.lookup with all: true). */
  resolveAll?: LookupAll;
}

/** Thrown from the lookup hook; carried through the request error so callers can tell a blocked target from a network fault. */
export class BlockedAddressError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedAddressError';
  }
}

const defaultResolveAll: LookupAll = (hostname, cb) => dnsLookup(hostname, { all: true, verbatim: true }, cb);

/** Builds the lookup hook Node's socket layer calls. Refuses the connection if any answer is not a public address. */
export function pinnedLookup(resolveAll: LookupAll = defaultResolveAll): LookupFunction {
  return (hostname, options, callback) => {
    resolveAll(hostname, (err, addresses) => {
      if (err) return callback(err, '', 0);
      const family = typeof options === 'object' && options ? options.family : undefined;
      const usable = addresses.filter((a) => !family || family === 0 || a.family === family);
      if (addresses.length === 0 || usable.length === 0) {
        const e: NodeJS.ErrnoException = new Error(`No DNS records found for ${hostname}.`);
        e.code = 'ENOTFOUND';
        return callback(e, '', 0);
      }
      // Same rule as the pre-connection check: every answer must be public, not just the one we would use.
      if (!addresses.every((a) => isPublicIp(a.address))) {
        return callback(new BlockedAddressError(`${hostname} resolves to a private or reserved address.`) as NodeJS.ErrnoException, '', 0);
      }
      if (typeof options === 'object' && options?.all) {
        (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, usable);
      } else {
        const first = usable[0]!;
        callback(null, first.address, first.family);
      }
    });
  };
}

function decode(res: http.IncomingMessage): Readable {
  const enc = String(res.headers['content-encoding'] ?? '').trim().toLowerCase();
  const sync = { flush: zlib.constants.Z_SYNC_FLUSH, finishFlush: zlib.constants.Z_SYNC_FLUSH };
  // Mirrors what fetch() decodes. The content-encoding header is kept so the report can still show it.
  const decoder =
    enc === 'gzip' || enc === 'x-gzip' ? zlib.createGunzip(sync)
    : enc === 'deflate' ? zlib.createInflate(sync)
    : enc === 'br' ? zlib.createBrotliDecompress()
    : null;
  if (!decoder) return res;
  // pipeline (not pipe) so an aborted or failed response also errors the decoded stream instead of leaving reads hanging.
  pipeline(res, decoder, () => undefined);
  return decoder;
}

function toHeaders(raw: http.IncomingHttpHeaders): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue;
    for (const item of Array.isArray(v) ? v : [v]) {
      try {
        h.append(k, item);
      } catch {
        /* skip header values the Fetch API rejects */
      }
    }
  }
  return h;
}

/** A fetch-compatible function (GET/HEAD, manual redirects) whose connections are pinned to vetted public addresses. */
export function createPinnedFetch(opts: PinnedFetchOptions = {}): (input: string, init: RequestInit) => Promise<Response> {
  const allow = new Set(opts.allowOrigins ?? []);
  const lookup = pinnedLookup(opts.resolveAll);
  return (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const url = new URL(input);
      const client = url.protocol === 'https:' ? https : url.protocol === 'http:' ? http : null;
      if (!client) return reject(new SafeFetchError('invalid_url', 'Only HTTP and HTTPS are supported.'));
      const headers: Record<string, string> = { 'accept-encoding': 'gzip, deflate, br' };
      new Headers(init.headers).forEach((v, k) => {
        headers[k] = v;
      });
      const req = client.request(url, {
        method: init.method ?? 'GET',
        headers,
        signal: init.signal ?? undefined,
        // A fresh connection per request: a pooled socket could have been opened to an earlier answer.
        agent: false,
        ...(allow.has(url.origin) ? {} : { lookup }),
      });
      req.on('error', (e) => {
        if (e instanceof BlockedAddressError || (e as { cause?: unknown }).cause instanceof BlockedAddressError) {
          return reject(new SafeFetchError('blocked_target', e.message));
        }
        reject(e);
      });
      req.on('response', (res) => {
        const status = res.statusCode ?? 0;
        const noBody = init.method === 'HEAD' || status === 204 || status === 304 || (status >= 100 && status < 200);
        const body = noBody ? null : (Readable.toWeb(decode(res)) as ReadableStream<Uint8Array>);
        if (noBody) res.resume();
        // Status codes outside 200-599 cannot be represented by Response; treat them as a network fault.
        if (status < 200 || status > 599) {
          res.destroy();
          return reject(new Error(`Unsupported HTTP status ${status}.`));
        }
        resolve(new Response(body, { status, statusText: res.statusMessage ?? '', headers: toHeaders(res.headers) }));
      });
      req.end();
    });
}
