"""Passive, unauthenticated public HTTPS root-document discovery.

No redirects, crawling, scripts, cookies, credentials, forms, browser actions or
cross-origin requests. Pin the TLS connection to a checked public IP address.
Run in a separate, time-limited subprocess; raw HTML is never persisted.
"""
from __future__ import annotations
import http.client
import ipaddress
import json
import re
import socket
import ssl
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit

MAX_BYTES = 128 * 1024
MAX_ROUTES = 100
FEATURES = {
    'authentication': {'login', 'signin', 'sign-in', 'register', 'signup', 'sign-up', 'auth'},
    'uploads': {'upload', 'uploads', 'document', 'documents'},
    'search': {'search'}, 'dashboard': {'dashboard'},
    'booking': {'booking', 'bookings', 'schedule'},
}
ROUTE = re.compile(r'^/[A-Za-z0-9/_-]{0,120}$')
# Do not save path segments that may contain private identifiers or tokens.
IDENTIFIER = re.compile(r'(?i)(?:[a-f0-9]{16,}|\d{5,}|[a-z0-9_-]{32,})')


def limitation(message):
    return {'status': 'UNVERIFIED', 'routes': [], 'features': [], 'limitations': [message]}


def validate_origin(origin):
    p = urlsplit(origin)
    if (p.scheme != 'https' or not p.hostname or p.username is not None or p.password is not None
            or p.path not in ('', '/') or p.query or p.fragment or p.port not in (None, 443)
            or '\\' in origin or any(c.isspace() for c in origin)):
        raise ValueError('Public inspection requires an exact HTTPS origin on port 443.')
    host = p.hostname.encode('idna').decode('ascii')
    if not re.fullmatch(r'[A-Za-z0-9.-]+', host) or '.' not in host or host.endswith('.'):
        raise ValueError('Public inspection requires a public DNS hostname.')
    # DNS names only, so numeric IP addresses and IPv6 literals are excluded.
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        raise ValueError('Public inspection requires a public DNS hostname.')
    return host.lower()


def public_addresses(host):
    addresses = []
    for entry in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM):
        address = ipaddress.ip_address(entry[4][0])
        if (not address.is_global or address.is_multicast or address.is_reserved
                or address.is_loopback or address.is_link_local or address.is_unspecified
                or (isinstance(address, ipaddress.IPv6Address) and (address.ipv4_mapped or address.sixtofour or address.teredo))):
            raise ValueError('Target resolves to a non-public or unsupported address.')
        if str(address) not in addresses:
            addresses.append(str(address))
    if not addresses:
        raise ValueError('No public DNS addresses found.')
    return addresses


class PinnedHTTPS(http.client.HTTPSConnection):
    def __init__(self, host, address):
        super().__init__(host, port=443, timeout=5, context=ssl.create_default_context())
        self.address = address

    def connect(self):
        raw = socket.create_connection((self.address, 443), timeout=self.timeout)
        try:
            self.sock = self._context.wrap_socket(raw, server_hostname=self.host)
        except BaseException:
            raw.close()
            raise


class PublicHTML(HTMLParser):
    def __init__(self, origin):
        super().__init__(convert_charrefs=True)
        self.origin = origin
        self.routes = set()
        self.features = set()
        self.controls = {'links': 0, 'forms': 0, 'buttons': 0, 'inputs': 0}

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'a' and a.get('href'):
            self.controls['links'] += 1
            try:
                target = urlsplit(urljoin(self.origin + '/', a['href']))
                current = urlsplit(self.origin)
                path = target.path or '/'
                if (target.scheme == current.scheme and target.hostname == current.hostname
                        and target.port in (None, 443) and target.username is None and target.password is None
                        and not target.query and not target.fragment and ROUTE.fullmatch(path)
                        and not IDENTIFIER.search(path) and len(self.routes) < MAX_ROUTES):
                    self.routes.add(path)
                    parts = set(path.lower().split('/'))
                    for feature, tokens in FEATURES.items():
                        if parts & tokens:
                            self.features.add(feature)
            except (ValueError, TypeError):
                pass
        elif tag == 'form':
            self.controls['forms'] += 1
            self.features.add('forms')
        elif tag == 'button':
            self.controls['buttons'] += 1
        elif tag in ('input', 'textarea', 'select'):
            self.controls['inputs'] += 1
            if (a.get('type') or '').lower() == 'password':
                self.features.add('authentication')
            if (a.get('type') or '').lower() == 'file':
                self.features.add('uploads')
            if (a.get('type') or '').lower() == 'search':
                self.features.add('search')


def parse_html(origin, html):
    parser = PublicHTML(origin)
    parser.feed(html)
    parser.close()
    if parser.routes:
        parser.features.add('navigation')
    return {'routes': sorted(parser.routes), 'features': sorted(parser.features), 'controls': parser.controls}


def inspect_public(origin):
    """Called in a child process. Do not return raw content or arbitrary error text."""
    try:
        host = validate_origin(origin)
        addresses = public_addresses(host)
        connection = PinnedHTTPS(host, addresses[0])
        try:
            connection.request('GET', '/', headers={'Accept': 'text/html', 'Accept-Encoding': 'identity',
                                'User-Agent': 'FRISQ-Passive-Discovery/1.0', 'Connection': 'close'})
            response = connection.getresponse()
            status = response.status
            if not 200 <= status < 300:
                return dict(limitation('Public root did not return a successful response; redirects were not followed.'), http_status=status)
            if response.getheader('Content-Type', '').split(';')[0].strip().lower() not in ('text/html', 'application/xhtml+xml'):
                return dict(limitation('Public root did not return HTML.'), http_status=status)
            if response.getheader('Content-Encoding', 'identity').lower() not in ('identity', ''):
                return dict(limitation('Unsupported compressed root response.'), http_status=status)
            body = response.read(MAX_BYTES + 1)
            info = parse_html('https://' + host, body[:MAX_BYTES].decode('utf-8', errors='replace'))
            limits = ['Only the unauthenticated public root HTML was retrieved. Linked pages, client-side rendering, sign-in, permissions and application behaviour were not tested.']
            if len(body) > MAX_BYTES:
                limits.append('Public root HTML reached the 128 KiB inspection limit.')
            return dict(info, status='OBSERVED', http_status=status, limitations=limits)
        finally:
            connection.close()
    except (OSError, ValueError, http.client.HTTPException, UnicodeError):
        return limitation('Public root could not be safely inspected: HTTPS, DNS or target access was unavailable or blocked.')


def discover_public(origin, cancel=None):
    if cancel and cancel():
        return limitation('Public discovery cancelled before execution.')
    try:
        # Fixed absolute interpreter and module path; input only on stdin, no shell.
        p = subprocess.run([sys.executable, '-I', str(Path(__file__).resolve())],
                           input=origin, text=True, capture_output=True, timeout=12)
        if p.returncode != 0:
            return limitation('Public discovery worker failed.')
        result = json.loads(p.stdout)
        if not isinstance(result, dict) or result.get('status') not in ('OBSERVED', 'UNVERIFIED'):
            return limitation('Public discovery worker returned invalid evidence.')
        return result
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return limitation('Public discovery worker could not complete within its time limit.')


if __name__ == '__main__':
    print(json.dumps(inspect_public(sys.stdin.read(2048))))
