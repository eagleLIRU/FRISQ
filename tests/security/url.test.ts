import { describe, expect, it } from 'vitest';
import { isInternalUrl, validateTargetUrl } from '../../worker/security/url';

const ok = (raw: string, allow: string[] = []) => {
  const r = validateTargetUrl(raw, { allowOrigins: allow });
  if (!r.ok) throw new Error(`expected ok for ${raw}, got ${r.code}`);
  return r;
};
const code = (raw: string, allow: string[] = []) => {
  const r = validateTargetUrl(raw, { allowOrigins: allow });
  return r.ok ? 'ok' : r.code;
};

describe('validateTargetUrl — normalisation', () => {
  it('assumes https for scheme-less input and lowercases the host', () => {
    expect(ok('Example.COM').normalized).toBe('https://example.com/');
  });
  it('keeps http but marks nothing special', () => {
    expect(ok('http://example.com/a?b=1#frag').normalized).toBe('http://example.com/a?b=1');
  });
  it('strips fragments and default ports', () => {
    expect(ok('https://example.com:443/x#y').normalized).toBe('https://example.com/x');
    expect(ok('http://example.com:80').normalized).toBe('http://example.com/');
  });
  it('trims whitespace and punycodes IDN hosts', () => {
    expect(ok('  https://bücher.de/  ').normalized).toBe('https://xn--bcher-kva.de/');
  });
  it('removes trailing dot from hostnames', () => {
    expect(ok('https://example.com./').host).toBe('example.com');
  });
});

describe('validateTargetUrl — rejects unsafe schemes and shapes', () => {
  it.each([
    ['javascript:alert(1)', 'unsupported_scheme'],
    ['data:text/html,<script>alert(1)</script>', 'unsupported_scheme'],
    ['file:///etc/passwd', 'unsupported_scheme'],
    ['ftp://example.com/', 'unsupported_scheme'],
    ['gopher://example.com/', 'unsupported_scheme'],
    ['mailto:a@b.co', 'unsupported_scheme'],
    ['https://user:pass@example.com/', 'credentials_not_allowed'],
    ['https://user@example.com/', 'credentials_not_allowed'],
    ['', 'empty'],
    ['   ', 'empty'],
    ['http://', 'invalid_url'],
    ['https://exa mple.com', 'invalid_url'],
    ['https://example.com/\u0000', 'invalid_url'],
    ['https://-bad-.com', 'invalid_url'],
    ['https://a..b.com', 'invalid_url'],
  ])('%s -> %s', (raw, expected) => expect(code(raw)).toBe(expected));

  it('rejects over-long URLs', () => {
    expect(code('https://example.com/' + 'a'.repeat(2100))).toBe('url_too_long');
  });
});

describe('validateTargetUrl — blocks private and special destinations', () => {
  it.each([
    'http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://0177.0.0.1/', 'http://localhost/',
    'http://LOCALHOST./', 'http://foo.localhost/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://10.0.0.5/',
    'http://192.168.0.1/', 'http://172.16.5.5/', 'http://169.254.169.254/latest/meta-data/', 'http://metadata.google.internal/',
    'http://printer.local/', 'http://nas.lan/', 'http://intranet.corp/', 'http://router.home.arpa/', 'http://0.0.0.0/',
    'http://[fe80::1]/', 'http://[fd00::1]/', 'http://100.64.0.1/', 'http://internalhost/', 'http://[::ffff:a9fe:a9fe]/',
  ])('blocks %s', (raw) => {
    const c = code(raw);
    expect(['private_address', 'blocked_hostname', 'invalid_url']).toContain(c);
    expect(c).not.toBe('ok');
  });

  it('blocks unusual ports', () => {
    expect(code('https://example.com:8443/')).toBe('port_not_allowed');
    expect(code('http://example.com:22/')).toBe('port_not_allowed');
    expect(code('http://example.com:6379/')).toBe('port_not_allowed');
  });

  it('allows public IP literals', () => {
    expect(ok('http://93.184.216.34/').host).toBe('93.184.216.34');
  });
});

describe('validateTargetUrl — dev allow-list is exact-origin only', () => {
  const allow = ['http://127.0.0.1:4599'];
  it('permits the exact allow-listed origin', () => {
    const r = ok('http://127.0.0.1:4599/page', allow);
    expect(r.devAllowed).toBe(true);
  });
  it('does not permit other ports or hosts on loopback', () => {
    expect(code('http://127.0.0.1:4600/', allow)).not.toBe('ok');
    expect(code('http://127.0.0.1/', allow)).not.toBe('ok');
    expect(code('http://localhost:4599/', allow)).not.toBe('ok');
  });
  it('is inert when the allow-list is empty', () => {
    expect(code('http://127.0.0.1:4599/', [])).not.toBe('ok');
  });
});

describe('isInternalUrl', () => {
  it('treats same host and www/apex variants as internal', () => {
    expect(isInternalUrl('https://example.com/', 'https://example.com/about')).toBe(true);
    expect(isInternalUrl('https://example.com/', 'https://www.example.com/about')).toBe(true);
    expect(isInternalUrl('https://www.example.com/', 'https://example.com/about')).toBe(true);
  });
  it('treats other hosts and subdomains as external', () => {
    expect(isInternalUrl('https://example.com/', 'https://blog.example.com/')).toBe(false);
    expect(isInternalUrl('https://example.com/', 'https://evil.com/')).toBe(false);
    expect(isInternalUrl('https://example.com/', 'https://example.com.evil.com/')).toBe(false);
  });
  it('requires matching port', () => {
    expect(isInternalUrl('http://127.0.0.1:4599/', 'http://127.0.0.1:4599/a')).toBe(true);
    expect(isInternalUrl('http://127.0.0.1:4599/', 'http://127.0.0.1:4600/a')).toBe(false);
  });
});
