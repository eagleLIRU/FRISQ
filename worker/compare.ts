import type { CompareResponse } from '../shared/api';
import { compareReports } from '../shared/compare';
import { HttpError } from './http';
import { getReport, type Caller } from './scans';
import type { Env } from './env';

export async function compareScans(env: Env, caller: Caller, baselineId: string, currentId: string): Promise<CompareResponse> {
  const [b, c] = await Promise.all([getReport(env, caller, baselineId), getReport(env, caller, currentId)]);
  if (!b.report || !c.report) {
    throw new HttpError(409, 'no_report', 'Both scans need a finished report to be compared.');
  }
  return { baseline: b.scan, current: c.scan, comparison: compareReports(b.report, c.report) };
}
