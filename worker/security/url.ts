import { ALLOWED_PORTS, MAX_URL_LENGTH } from '../../shared/constants.js';
import { isIpLiteral, isPublicIp } from './ip.js';

export type UrlErrorCode =
  | 'empty'
  | 'url_too_long'
  | 'invalid_url'
  | 'unsupported_scheme'
  | 'credentials_not_allowed'
  | 'port_not_allowed'
  | 'private_address'
  | 'blocked_hostname';

export interface ValidatedUrl {
  ok: true;
  url: URL;
  /** Canonical absolute URL (no fragment, default port removed). */
  normalized: string;
  /** Lowercase hostname without trailing dot (IPv6 keeps brackets). */
  host: string;
  origin: string;
  /** True when the origin matched the DEV_ALLOW_ORIGINS allow-list (never true in production). */
  devAllowed: boolean;
}

export interface UrlRejection {
  ok: false;
  code: UrlErrorCode;
  message: string;
}

export interface ValidateOptions {
  /** Exact origins (scheme://host[:port]) permitted even if private. Dev/test only. */
  allowOrigins?: readonly string[];
}

const BLOCKED_TLDS = new Set([
  'localhost', 'local', 'internal', 'intranet', 'lan', 'home', 'corp', 'private', 'invalid', 'test', 'example', 'arpa', 'localdomain',
]);
const BLOCKED_HOSTS = new Set(['metadata', 'instance-data', 'kubernetes', 'kubernetes.default']);

const reject = (code: UrlErrorCode, message: string): UrlRejection => ({ ok: false, code, message });

const MESSAGES: Record<UrlErrorCode, string> = {
  empty: 'Enter a website URL to scan.',
  url_too_long: `That URL is longer than ${MAX_URL_LENGTH} characters.`,
  invalid_url: 'That does not look like a valid website address.',
  unsupported_scheme: 'Only http:// and https:// websites can be scanned.',
  credentials_not_allowed: 'URLs containing a username or password are not allowed.',
  port_not_allowed: 'Only the standard web ports (80 and 443) can be scanned.',
  private_address: 'Private, loopback and link-local network addresses cannot be scanned.',
  blocked_hostname: 'That hostname is reserved or internal and cannot be scanned.',
};
export const urlErrorMessage = (code: UrlErrorCode): string => MESSAGES[code];

function validHostnameLabels(hostname: string): boolean {
  if (hostname.length > 253) return false;
  return hostname.split('.').every((l) => /^(?!-)[a-z0-9-]{1,63}(?<!-)$/.test(l));
}

/**
 * Validates and normalises a user-supplied or redirect-supplied URL string.
 * Pure and synchronous: DNS-based checks happen separately in `assertPublicHost`.
 */
export function validateTargetUrl(raw: string, opts: ValidateOptions = {}): ValidatedUrl | UrlRejection {
  let input = (raw ?? '').trim();
  if (input === '') return reject('empty', MESSAGES.empty);
  if (input.length > MAX_URL_LENGTH) return reject('url_too_long', MESSAGES.url_too_long);
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(input)) return reject('invalid_url', MESSAGES.invalid_url);

  const scheme = /^([a-z][a-z0-9+.-]*):(.*)$/is.exec(input);
  if (scheme) {
    const rest = scheme[2] ?? '';
    if (rest.startsWith('//')) {
      const s = (scheme[1] ?? '').toLowerCase();
      if (s !== 'http' && s !== 'https') return reject('unsupported_scheme', MESSAGES.unsupported_scheme);
    } else if (/^\d{1,5}([/?#]|$)/.test(rest)) {
      input = `https://${input}`; // "host:8080/path" — a host with a port, not a scheme
    } else {
      return reject('unsupported_scheme', MESSAGES.unsupported_scheme);
    }
  } else {
    input = `https://${input}`;
  }

  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return reject('invalid_url', MESSAGES.invalid_url);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return reject('unsupported_scheme', MESSAGES.unsupported_scheme);
  if (url.username !== '' || url.password !== '') return reject('credentials_not_allowed', MESSAGES.credentials_not_allowed);

  url.hash = '';
  let host = url.hostname.toLowerCase();
  if (host.endsWith('.') && !host.endsWith(']')) {
    host = host.slice(0, -1);
    url.hostname = host;
  }
  if (host === '') return reject('invalid_url', MESSAGES.invalid_url);

  const allowed = (opts.allowOrigins ?? []).includes(url.origin);
  const normalized = url.href;
  const base = { ok: true as const, url, normalized, host, origin: url.origin, devAllowed: allowed };
  if (allowed) return base;

  const literal = isIpLiteral(host);
  if (literal) {
    if (!isPublicIp(host)) return reject('private_address', MESSAGES.private_address);
  } else {
    if (!validHostnameLabels(host)) return reject('invalid_url', MESSAGES.invalid_url);
    const labels = host.split('.');
    const tld = labels[labels.length - 1] ?? '';
    if (labels.length < 2 || BLOCKED_TLDS.has(tld) || BLOCKED_HOSTS.has(host)) {
      return reject('blocked_hostname', MESSAGES.blocked_hostname);
    }
  }
  if (!ALLOWED_PORTS.includes(url.port)) return reject('port_not_allowed', MESSAGES.port_not_allowed);
  return base;
}

const stripWww = (h: string): string => (h.startsWith('www.') ? h.slice(4) : h);

/** Same-site test used for crawl scope: same host (www ≡ apex), same port; scheme may differ (http→https). */
export function isInternalUrl(baseHref: string, candidateHref: string): boolean {
  try {
    const a = new URL(baseHref);
    const b = new URL(candidateHref);
    return stripWww(a.hostname.toLowerCase()) === stripWww(b.hostname.toLowerCase()) && a.port === b.port;
  } catch {
    return false;
  }
}

/** Resolves a link against its base and returns a canonical http(s) URL without fragment, or null. */
export function resolveHttpUrl(href: string, baseHref: string): string | null {
  try {
    const trimmed = href.trim();
    if (trimmed === '') return null;
    const u = new URL(trimmed, baseHref);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}
