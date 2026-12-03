import { request } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

/** The public Worker never receives these requests or the launcher secret. */
export function localBridge(): Plugin {
  return {
    name: 'frisq-local-bridge',
    enforce: 'pre',
    apply: 'serve',
    configureServer(server) {
      const port = Number(process.env.FRISQ_BRIDGE_PORT);
      const token = process.env.FRISQ_BRIDGE_TOKEN;
      const uiPort = Number(process.env.FRISQ_UI_PORT || '5173');
      if (!Number.isInteger(port) || port < 1 || port > 65535 || !token || !/^[a-f0-9]{64}$/.test(token)) return;
      const origin = `http://127.0.0.1:${uiPort}`;
      const fail = (res: ServerResponse, status: number, message: string) => {
        if (res.headersSent) { res.destroy(); return; }
        res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        res.end(JSON.stringify({ error: { message } }));
      };
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        if (!req.url?.startsWith('/api/local/')) { next(); return; }
        const method = req.method ?? '';
        const site = req.headers['sec-fetch-site'];
        if (req.headers.host !== `127.0.0.1:${uiPort}` || req.headers['x-frisq-local'] !== '1' || (req.headers.origin && req.headers.origin !== origin) || (site && site !== 'same-origin' && site !== 'none') || (method !== 'GET' && req.headers.origin !== origin)) {
          fail(res, 403, 'Local bridge requests must originate from this local FRISQ window.'); return;
        }
        if (!['GET', 'POST', 'DELETE'].includes(method) || !/^\/api\/local\/[a-z0-9/-]+$/.test(req.url)) { fail(res, 404, 'Unknown local endpoint.'); return; }
        const length = Number(req.headers['content-length'] ?? '0');
        if (req.headers['transfer-encoding'] || !Number.isSafeInteger(length) || length < 0 || length > 256 * 1024) { fail(res, 413, 'Request too large or unsupported encoding.'); return; }
        const upstream = request({ hostname: '127.0.0.1', port, path: req.url, method, headers: {
          host: `127.0.0.1:${port}`, authorization: req.headers.authorization ?? '', 'x-frisq-bridge-token': token,
          ...(method === 'POST' ? { 'content-type': req.headers['content-type'] ?? '', 'content-length': String(length) } : {}),
        } }, (response) => {
          res.writeHead(response.statusCode ?? 502, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' });
          response.pipe(res);
        });
        upstream.setTimeout(req.url === '/api/local/browse-folder' ? 125_000 : 30_000, () => upstream.destroy());
        upstream.on('error', () => fail(res, 503, 'Local audit service unavailable. Restart FRISQ locally.'));
        req.on('aborted', () => upstream.destroy());
        res.on('close', () => { if (!res.writableEnded) upstream.destroy(); });
        if (method === 'POST') req.pipe(upstream); else upstream.end();
      });
    },
  };
}
