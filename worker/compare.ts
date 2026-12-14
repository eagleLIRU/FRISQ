import type { CompareResponse } from '../shared/api.js';
import { compareReports } from '../shared/compare.js';
import { HttpError } from './http.js';
import { getReport, type Caller } from './scans.js';
import type { Env } from './env.js';

export async function compareScans(env: Env, caller: Caller, baselineId: string, currentId: string): Promise<CompareResponse> {
  const [b, c] = await Promise.all([getReport(env, caller, baselineId), getReport(env, caller, currentId)]);
  if (!b.report || !c.report) {
    throw new HttpError(409, 'no_report', 'Both scans need a finished report to be compared.');
  }
  return { baseline: b.scan, current: c.scan, comparison: compareReports(b.report, c.report) };
}
