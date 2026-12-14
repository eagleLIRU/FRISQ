import { lookup as dnsLookup } from 'node:dns/promises';
import { Agent, fetch as undiciFetch } from 'undici';
import { isIpLiteral, isPublicIp } from './ip.js';
import { SafeFetchError } from './safe-fetch.js';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/**
 * Connection-pinned fetch for production. For each request it resolves the host once, rejects the
 * request unless every address is public, and then opens the TCP connection to that exact validated
 * address (undici `connect.lookup`). TLS still verifies the certificate for the hostname (SNI and
 * Host are unchanged). This closes the DNS-rebinding gap that a separate check-then-fetch leaves open.
 * Origins listed in `allowOrigins` (dev fixtures only) bypass the pin; they are empty in production.
 */
export function createPinnedFetch(allowOrigins: readonly string[]): FetchLike {
  return async (input, init) => {
    const url = new URL(input);
    if (allowOrigins.includes(url.origin)) return fetch(input, init);

    const host = url.hostname.replace(/^\[|\]$/g, '');
    const addresses: Array<{ address: string; family: number }> = isIpLiteral(host)
      ? [{ address: host, family: host.includes(':') ? 6 : 4 }]
      : (await dnsLookup(host, { all: true, verbatim: true })).map((a) => ({ address: a.address, family: a.family }));

    if (addresses.length === 0 || !addresses.every((a) => isPublicIp(a.address))) {
      throw new SafeFetchError('blocked_target', 'The website resolves to a private or reserved address.', []);
    }
    const target = addresses[0]!;
    const dispatcher = new Agent({
      connect: {
        lookup: (_hostname, options, callback) => {
          if (options.all) callback(null, [target]);
          else callback(null, target.address, target.family);
        },
      },
    });
    const res = await undiciFetch(input, { ...(init as object), dispatcher } as Parameters<typeof undiciFetch>[1]);
    return res as unknown as Response;
  };
}
