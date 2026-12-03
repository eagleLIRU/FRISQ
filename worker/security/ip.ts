/**
 * IP literal parsing and public-address classification.
 * Fail-closed: anything that is not a recognised public unicast address is rejected.
 */

export function parseIPv4(input: string): [number, number, number, number] | null {
  const parts = input.split('.');
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    out.push(n);
  }
  return out as [number, number, number, number];
}

/** Parses an IPv6 literal (no brackets, no zone id) into 8 hextets, or null. */
export function parseIPv6(input: string): number[] | null {
  if (!input.includes(':')) return null;
  let s = input;
  // Embedded IPv4 tail (e.g. ::ffff:127.0.0.1)
  const lastColon = s.lastIndexOf(':');
  const tail = s.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIPv4(tail);
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    s = `${s.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const doubleColon = s.split('::');
  if (doubleColon.length > 2) return null;
  const toGroups = (part: string): string[] | null => {
    if (part === '') return [];
    const groups = part.split(':');
    for (const g of groups) if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
    return groups;
  };
  const head = toGroups(doubleColon[0] ?? '');
  if (!head) return null;
  let groups: string[];
  if (doubleColon.length === 2) {
    const rest = toGroups(doubleColon[1] ?? '');
    if (!rest) return null;
    const missing = 8 - head.length - rest.length;
    if (missing < 1) return null;
    groups = [...head, ...Array<string>(missing).fill('0'), ...rest];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return null;
  return groups.map((g) => parseInt(g, 16));
}

function isPublicV4(o: readonly number[]): boolean {
  const [a, b, c] = o as [number, number, number, number];
  if (a === 0) return false; // "this network"
  if (a === 10) return false; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 127) return false; // loopback
  if (a === 169 && b === 254) return false; // link-local + cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false; // RFC1918
  if (a === 192 && b === 0 && c === 0) return false; // IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return false; // TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay (deprecated)
  if (a === 192 && b === 168) return false; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a >= 224) return false; // multicast + reserved + broadcast
  return true;
}

function isPublicV6(h: readonly number[]): boolean {
  const g = (i: number): number => h[i] ?? 0;
  const embedded = (hi: number, lo: number): boolean => isPublicV4([hi >> 8, hi & 0xff, lo >> 8, lo & 0xff]);
  const allZero = (from: number, to: number): boolean => h.slice(from, to).every((x) => x === 0);

  if (allZero(0, 8)) return false; // ::
  if (allZero(0, 7) && g(7) === 1) return false; // ::1
  // IPv4-mapped ::ffff:a.b.c.d — judge by the embedded IPv4
  if (allZero(0, 5) && g(5) === 0xffff) return embedded(g(6), g(7));
  // IPv4-compatible ::a.b.c.d (deprecated) — never public in practice
  if (allZero(0, 6)) return false;
  // NAT64 well-known prefix 64:ff9b::/96 — judge by the embedded IPv4
  if (g(0) === 0x64 && g(1) === 0xff9b && allZero(2, 6)) return embedded(g(6), g(7));
  if (g(0) === 0x64 && g(1) === 0xff9b && g(2) === 1) return false; // local-use NAT64
  // 6to4 2002::/16 — judge by the embedded IPv4
  if (g(0) === 0x2002) return embedded(g(1), g(2));
  // Only global unicast 2000::/3 may be public
  if ((g(0) & 0xe000) !== 0x2000) return false;
  if (g(0) === 0x2001 && g(1) < 0x200) return false; // 2001::/23 IETF assignments (Teredo, ORCHID, …)
  if (g(0) === 0x2001 && g(1) === 0xdb8) return false; // documentation
  if (g(0) === 0x3fff && (g(1) & 0xf000) === 0) return false; // 3fff::/20 documentation
  return true;
}

/** True only for a syntactically valid IP literal that is a public, globally routable unicast address. */
export function isPublicIp(input: string): boolean {
  let ip = input.trim();
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  const zone = ip.indexOf('%');
  if (zone !== -1) return false; // zone ids imply link-local scope
  const v4 = parseIPv4(ip);
  if (v4) return isPublicV4(v4);
  const v6 = parseIPv6(ip);
  if (v6) return isPublicV6(v6);
  return false;
}

/** True when the string looks like an IP literal (v4 or v6), regardless of whether it is public. */
export function isIpLiteral(input: string): boolean {
  let ip = input.trim();
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  return parseIPv4(ip) !== null || parseIPv6(ip) !== null;
}
