import { describe, expect, it } from 'vitest';
import { isPublicIp, parseIPv4, parseIPv6 } from '../../worker/security/ip';

describe('parseIPv4', () => {
  it('parses dotted quads', () => {
    expect(parseIPv4('1.2.3.4')).toEqual([1, 2, 3, 4]);
  });
  it('rejects malformed input', () => {
    for (const bad of ['1.2.3', '1.2.3.4.5', '256.1.1.1', '01.2.3.4x', 'a.b.c.d', '', '1.2.3.-4']) {
      expect(parseIPv4(bad), bad).toBeNull();
    }
  });
});

describe('parseIPv6', () => {
  it('expands compressed forms', () => {
    expect(parseIPv6('::1')).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(parseIPv6('2001:db8::ff00:42:8329')).toEqual([0x2001, 0xdb8, 0, 0, 0, 0xff00, 0x42, 0x8329]);
  });
  it('parses embedded IPv4', () => {
    expect(parseIPv6('::ffff:127.0.0.1')).toEqual([0, 0, 0, 0, 0, 0xffff, 0x7f00, 0x0001]);
  });
  it('rejects malformed input', () => {
    for (const bad of ['1::2::3', 'gggg::1', '12345::1', ':::', '1:2:3:4:5:6:7:8:9']) {
      expect(parseIPv6(bad), bad).toBeNull();
    }
  });
});

describe('isPublicIp — IPv4', () => {
  const blocked = [
    '0.0.0.0', '0.1.2.3', '10.0.0.1', '10.255.255.255', '100.64.0.1', '100.127.255.255', '127.0.0.1', '127.255.255.254',
    '169.254.169.254', '169.254.0.1', '172.16.0.1', '172.31.255.255', '192.0.0.1', '192.0.2.5', '192.168.1.1',
    '198.18.0.1', '198.19.255.255', '198.51.100.7', '203.0.113.9', '224.0.0.1', '239.255.255.255', '240.0.0.1', '255.255.255.255',
  ];
  const allowed = ['1.1.1.1', '8.8.8.8', '93.184.216.34', '172.15.255.255', '172.32.0.1', '100.63.255.255', '100.128.0.1', '198.17.255.255', '198.20.0.1', '223.255.255.255'];
  it.each(blocked)('blocks %s', (ip) => expect(isPublicIp(ip)).toBe(false));
  it.each(allowed)('allows %s', (ip) => expect(isPublicIp(ip)).toBe(true));
});

describe('isPublicIp — IPv6', () => {
  const blocked = [
    '::', '::1', 'fe80::1', 'fe80::abcd:1', 'fc00::1', 'fd12:3456:789a::1', 'fec0::1', 'ff02::1', '2001:db8::1',
    '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:169.254.169.254', '::ffff:7f00:1', '64:ff9b::7f00:1', '64:ff9b::a9fe:a9fe',
    '2002:7f00:0001::1', '2002:a9fe:a9fe::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2', '100::1', '3fff::1', '[::1]',
  ];
  const allowed = ['2606:4700:4700::1111', '2001:4860:4860::8888', '2a00:1450:4001:81b::200e', '::ffff:8.8.8.8', '2002:0808:0808::1'];
  it.each(blocked)('blocks %s', (ip) => expect(isPublicIp(ip)).toBe(false));
  it.each(allowed)('allows %s', (ip) => expect(isPublicIp(ip)).toBe(true));
});

describe('isPublicIp — non-IP input', () => {
  it('returns false for anything that is not an IP literal (fail closed)', () => {
    for (const v of ['example.com', '', 'not-an-ip', '1.2.3']) expect(isPublicIp(v), v).toBe(false);
  });
});
