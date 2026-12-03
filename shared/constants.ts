export const APP_NAME = 'FRISQ';
export const TAGLINE = 'Scan. Detect. Fix.';
export const SCORING_VERSION = '1.0.0';

export type ScanMode = 'quick' | 'deep' | 'ai';
export const SCAN_MODES: readonly ScanMode[] = ['quick', 'deep', 'ai'];

/**
 * Per-mode crawl limits. These are chosen to fit Cloudflare Workers Free:
 * a single advance() call is limited to STEP_LIMITS (50 external subrequests / 10 ms CPU per invocation),
 * while the totals below bound the whole scan across many resumable steps.
 */
export interface ModeLimits {
  /** Maximum HTML pages analysed (including the start page). */
  maxPages: number;
  /** Maximum link depth from the start page (0 = start page only). */
  maxDepth: number;
  /** Maximum outbound HTTP requests over the whole scan (pages, robots, sitemap, link checks, redirects, DNS). */
  maxRequests: number;
  /** Maximum wall-clock duration from first step to last. */
  maxDurationMs: number;
  /** Maximum internal links verified with HEAD/GET (broken-link check). */
  maxLinkChecks: number;
}

export const MODE_LIMITS: Record<ScanMode, ModeLimits> = {
  quick: { maxPages: 1, maxDepth: 0, maxRequests: 24, maxDurationMs: 90_000, maxLinkChecks: 0 },
  deep: { maxPages: 25, maxDepth: 3, maxRequests: 150, maxDurationMs: 240_000, maxLinkChecks: 40 },
  ai: { maxPages: 8, maxDepth: 2, maxRequests: 60, maxDurationMs: 150_000, maxLinkChecks: 0 },
};

export const HTTP_LIMITS = {
  timeoutMs: 8_000,
  maxRedirects: 5,
  maxHtmlBytes: 1_000_000,
  /** HTML beyond this many bytes is not fed to the parser (CPU guard for the 10 ms Free-plan budget). */
  maxParseBytes: 64_000,
  /** Analysis cap used instead of maxParseBytes while a step is being retried after a platform-limit failure. */
  lightParseBytes: 16_000,
  maxRobotsBytes: 160_000,
  maxSitemapBytes: 400_000,
  maxTextProbeBytes: 64_000,
  concurrency: 4,
  minRequestIntervalMs: 120,
  maxCrawlDelayMs: 2_000,
  userAgent: 'WebDocBot/1.0 (website audit; honours robots.txt)',
} as const;

/** Budgets for one advance() invocation (Workers Free: 50 subrequests, 50 D1 queries, 10 ms CPU). */
export const STEP_LIMITS = {
  maxExternalRequests: 30,
  maxPagesPerStep: 1,
  maxLinkChecksPerStep: 10,
  maxStepWallMs: 20_000,
  leaseMs: 45_000,
} as const;

export const STORAGE_LIMITS = {
  maxEventsPerScan: 250,
  maxEvidenceChars: 400,
  maxResultBytes: 1_500_000,
  retentionDays: 30,
  maxScansPerOwner: 40,
  /** A running scan with no progress for this long becomes `interrupted`. */
  resumeWindowMs: 60 * 60 * 1000,
  sameHostCooldownMs: 15_000,
} as const;

export const DEFAULT_QUOTAS = {
  globalDaily: 120,
  ownerDaily: 15,
  ipDaily: 25,
  maxConcurrentPerOwner: 2,
} as const;

export const ALLOWED_PORTS: readonly string[] = ['', '80', '443'];

export const MAX_URL_LENGTH = 2048;

/** Shape of a workspace key (random base64url secret). Shared by the Worker (via Zod) and the browser (plain regex, no Zod). */
export const WORKSPACE_KEY_RE = /^[A-Za-z0-9_-]{32,128}$/;
