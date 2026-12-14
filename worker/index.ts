import { SCORING_VERSION, type ScanMode } from '../shared/constants.js';
import { afterSeqSchema, createScanSchema, idSchema, workspaceKeySchema } from '../shared/schemas.js';
import { guard } from './db.js';
import type { Env } from './env.js';
import { HttpError, errorResponse, json, readJson, sha256Hex } from './http.js';
import { advanceScan, cancelScan, createScan, deleteAllScans, deleteScan, getConfig, getEvents, getReport, getScan, listScans, type Caller } from './scans.js';
import { compareScans } from './compare.js';

/**
 * FRISQ API. Everything under /api/* except /api/health requires a workspace key
 * (`Authorization: Bearer <key>`); the server only ever stores SHA-256(key) and returns 404 for other workspaces' scans.
 */

async function authenticate(request: Request, env: Env): Promise<Caller> {
  const header = request.headers.get('authorization') ?? '';
  const m = /^Bearer\s+(\S+)$/i.exec(header);
  const parsed = workspaceKeySchema.safeParse(m?.[1]);
  if (!parsed.success) throw new HttpError(401, 'unauthorized', 'A valid workspace key is required. Reload FRISQ to create one.');
  const ownerHash = await sha256Hex(parsed.data);
  // x-vercel-forwarded-for is set by Vercel's edge from the TCP peer, so clients cannot choose it. Local development has none.
  const ip = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const ipHash = (await sha256Hex(`${env.IP_HASH_SALT ?? ''}|${ip}|${new Date().toISOString().slice(0, 10)}`)).slice(0, 16);
  return { ownerHash, ipHash };
}

function parseId(raw: string | undefined): string {
  const r = idSchema.safeParse(raw);
  if (!r.success) throw new HttpError(404, 'not_found', 'That scan was not found in this workspace.');
  return r.data;
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();

  if (!path.startsWith('/api/')) throw new HttpError(404, 'not_found', 'Not found.');

  if (path === '/api/health' && method === 'GET') {
    let db = 'ok';
    try {
      await guard(() => env.DB.prepare('SELECT 1').first());
    } catch {
      db = 'unavailable';
    }
    return json({ ok: db === 'ok', name: 'webdoc', scoringVersion: SCORING_VERSION, db }, db === 'ok' ? 200 : 503);
  }

  const caller = await authenticate(request, env);

  if (path === '/api/config' && method === 'GET') return json(await getConfig(env, caller));

  if (path === '/api/scans') {
    if (method === 'GET') return json(await listScans(env, caller));
    if (method === 'POST') {
      const body = createScanSchema.safeParse(await readJson(request));
      if (!body.success) throw new HttpError(400, 'invalid_request', body.error.issues[0]?.message ?? 'Invalid request.');
      const scan = await createScan(env, caller, { url: body.data.url, mode: body.data.mode as ScanMode, baselineScanId: body.data.baselineScanId });
      return json({ scan }, 201);
    }
    if (method === 'DELETE') return json({ deleted: await deleteAllScans(env, caller) });
    throw new HttpError(405, 'method_not_allowed', 'Method not allowed.');
  }

  const m = /^\/api\/scans\/([^/]+)(?:\/([a-z]+)(?:\/([^/]+))?)?$/.exec(path);
  if (m) {
    const id = parseId(m[1]);
    const action = m[2];
    const arg = m[3];
    const after = afterSeqSchema.parse(url.searchParams.get('after') ?? 0);
    if (!action) {
      if (method === 'GET') return json(await getScan(env, caller, id));
      if (method === 'DELETE') {
        await deleteScan(env, caller, id);
        return json({ deleted: true });
      }
    } else if (action === 'advance' && method === 'POST') return json(await advanceScan(env, caller, id, after));
    else if (action === 'events' && method === 'GET') return json(await getEvents(env, caller, id, after));
    else if (action === 'report' && method === 'GET') return json(await getReport(env, caller, id));
    else if (action === 'cancel' && method === 'POST') return json(await cancelScan(env, caller, id));
    else if (action === 'compare' && method === 'GET' && arg) return json(await compareScans(env, caller, id, parseId(arg)));
    throw new HttpError(405, 'method_not_allowed', 'Method not allowed.');
  }
  throw new HttpError(404, 'not_found', 'Not found.');
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await route(request, env);
    } catch (e) {
      return errorResponse(e);
    }
  },
};
