import { z } from 'zod';
import { MAX_URL_LENGTH, SCAN_MODES, WORKSPACE_KEY_RE } from './constants.js';

export const workspaceKeySchema = z.string().regex(WORKSPACE_KEY_RE, 'Invalid workspace key');

export const createScanSchema = z.object({
  url: z.string().trim().min(1, 'Enter a website URL to scan.').max(MAX_URL_LENGTH, `That URL is longer than ${MAX_URL_LENGTH} characters.`),
  mode: z.enum(SCAN_MODES as unknown as [string, ...string[]]),
  baselineScanId: z.uuid().optional(),
});
export type CreateScanInput = z.infer<typeof createScanSchema>;

export const afterSeqSchema = z.coerce.number().int().min(0).max(1_000_000).catch(0);

export const idSchema = z.uuid();
