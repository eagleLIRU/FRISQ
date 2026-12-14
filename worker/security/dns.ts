import { isIpLiteral } from './ip.js';
import { SafeFetchError, type RequestBudget, type Resolver } from './safe-fetch.js';

const DOH_ENDPOINT = 'https://cloudflare-dns.com/dns-query';
const TYPE_CODES = { A: 1, AAAA: 28 } as const;

interface DohAnswer {
  type?: number;
  data?: string;
}
interface DohResponse {
  Status?: number;
  Answer?: DohAnswer[];
}

export interface DohOptions {
  fetch: typeof fetch;
  budget: RequestBudget;
  endpoint?: string;
  timeoutMs?: number;
}

/**
 * DNS-over-HTTPS resolver (Cloudflare public resolver, free). Used to inspect every address a hostname
 * resolves to before FRISQ connects, because fetch() cannot pin a connection to a vetted IP.
 * Each lookup spends one unit of the step's subrequest budget. Fails closed on transport/server errors.
 */
export function createDohResolver(opts: DohOptions): Resolver {
  const endpoint = opts.endpoint ?? DOH_ENDPOINT;
  const timeoutMs = opts.timeoutMs ?? 3_000;
  return async (hostname, type) => {
    opts.budget.consume();
    const url = `${endpoint}?name=${encodeURIComponent(hostname)}&type=${type}`;
    let res: Response;
    try {
      res = await opts.fetch(url, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new SafeFetchError('dns_unavailable', 'DNS lookup failed.');
    }
    if (res.ok === false) throw new SafeFetchError('dns_unavailable', `DNS resolver returned HTTP ${res.status}.`);
    let json: DohResponse;
    try {
      json = (await res.json()) as DohResponse;
    } catch {
      throw new SafeFetchError('dns_unavailable', 'DNS resolver returned an unreadable response.');
    }
    if (json.Status === 3) return []; // NXDOMAIN
    if (json.Status !== 0) throw new SafeFetchError('dns_unavailable', `DNS resolver status ${String(json.Status)}.`);
    const wanted = TYPE_CODES[type];
    return (json.Answer ?? [])
      .filter((a) => a.type === wanted && typeof a.data === 'string' && isIpLiteral(a.data))
      .map((a) => a.data as string);
  };
}
