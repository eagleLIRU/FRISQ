import worker from '../worker/index';
import { envFromProcess } from '../worker/runtime';
import { HttpError, errorResponse } from '../worker/http';

/**
 * Vercel Function for every /api/* request (see vercel.json). The fetch handler in worker/index.ts is unchanged;
 * only the runtime adapter differs. The Python security bridge is never routed here.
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
