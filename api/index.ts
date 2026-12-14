import worker from '../worker/index.js';
import { envFromProcess } from '../worker/runtime.js';
import { HttpError, errorResponse } from '../worker/http.js';

/**
 * Vercel Function for every /api/* request. vercel.json rewrites /api/:path* here, because a `[...route]` file name is
 * not a catch-all outside Next.js (it only matched one path segment). A rewrite keeps the original URL, so the router in
 * worker/index.ts still sees /api/scans/<id>/events and so on. Relative imports carry `.js` because the deployed
 * function runs as native ES modules ("type": "module"), where Node needs file extensions.
 * The Python security bridge is never routed here.
 */
export const config = { maxDuration: 60 };

export default {
  async fetch(request: Request): Promise<Response> {
    let env;
    try {
      env = envFromProcess();
    } catch {
      return errorResponse(new HttpError(503, 'storage_unavailable', 'FRISQ is not connected to its database yet. The site owner needs to set DATABASE_URL.'));
    }
    return worker.fetch(request, env);
  },
};
