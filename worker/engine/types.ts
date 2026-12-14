import type { ScanMode } from '../../shared/constants.js';
import type { CheckResult, EventStage, EventStatus } from '../../shared/types.js';
import type { AiBotAccessRow, ParsedRobots } from './robots.js';
import type { PageFacts } from './html.js';
import type { RedirectHop } from '../security/safe-fetch.js';

/** Response headers worth keeping as audit evidence (everything else is discarded to keep checkpoints small). */
export const KEPT_HEADERS = [
  'server', 'x-powered-by', 'strict-transport-security', 'content-security-policy', 'x-frame-options', 'x-content-type-options',
  'referrer-policy', 'permissions-policy', 'x-robots-tag', 'content-language', 'cache-control', 'content-encoding', 'x-generator',
  'cf-ray', 'x-vercel-id', 'x-nf-request-id', 'x-github-request-id', 'x-shopify-stage', 'x-wix-request-id', 'x-drupal-cache', 'x-pingback',
] as const;

export type DigestFacts = Omit<PageFacts, 'links' | 'images' | 'stylesheets' | 'hreflangs'> & {
  imageMissingSamples: string[];
  emptyLinkSamples: string[];
};

export interface PageDigest {
  /** URL as requested (normalised). */
  url: string;
  finalUrl: string;
  depth: number;
  via: 'start' | 'link' | 'sitemap';
  status: number;
  ok: boolean;
  isHtml: boolean;
  contentType: string;
  bytes: number;
  truncated: boolean;
  elapsedMs: number;
  hops: RedirectHop[];
  headers: Record<string, string>;
  /** Raw X-Robots-Tag value(s). */
  xRobots: string;
  facts: DigestFacts | null;
  internalLinks: number;
  externalLinks: number;
  nofollowLinks: number;
  /** Failure code + message when the request itself failed (status is 0 in that case). */
  error?: { code: string; message: string };
}

export type RobotsStatus = 'found' | 'missing' | 'unreachable' | 'invalid' | 'not_tested';

export interface RobotsData {
  status: RobotsStatus;
  url: string;
  httpStatus: number | null;
  contentType: string;
  bytes: number;
  /** Groups reduced to the tokens FRISQ evaluates (*, webdocbot, googlebot, AI bots). */
  parsed: ParsedRobots | null;
  invalidLines: number;
  truncated: boolean;
  /** Groups in the file as published (`parsed` only keeps the groups FRISQ evaluates). */
  groupCount: number;
  sitemaps: string[];
  aiBots: AiBotAccessRow[];
  /** Crawl-delay (seconds) that applies to FRISQ, if declared. */
  crawlDelaySec: number | null;
  note?: string;
}

export interface SitemapData {
  status: 'found' | 'missing' | 'invalid' | 'not_tested';
  url: string | null;
  discoveredVia: 'robots' | 'default' | null;
  httpStatus: number | null;
  kind: 'urlset' | 'index' | 'invalid' | null;
  urlCount: number;
  sample: string[];
  offsite: number;
  invalidLastmod: number;
  invalidLocs: number;
  lastmodCount: number;
  childFetched: string | null;
  /** Number of child sitemaps when the file is a sitemap index. */
  children: number;
  note?: string;
}

export interface ProbeResult {
  url: string;
  status: number;
  finalUrl: string;
  hops: number;
  error?: string;
  /** noindex seen in X-Robots-Tag (HEAD probes cannot see meta tags). */
  noindexHeader?: boolean;
}

export interface SiteData {
  robots: RobotsData;
  sitemap: SitemapData;
  llms: { status: 'found' | 'missing' | 'not_tested'; url: string | null; httpStatus: number | null; bytes: number };
  httpRedirect: { tested: boolean; status: number | null; finalUrl: string | null; error?: string; skippedReason?: string };
  soft404: { tested: boolean; probeUrl: string | null; status: number | null; hops: number; finalUrl: string | null; error?: string };
  sitemapProbes: ProbeResult[];
  canonicalProbes: ProbeResult[];
  startError?: { code: string; message: string };
}

export interface LinkRef {
  /** Number of links to this target across examined pages. */
  n: number;
  /** Up to 3 source pages. */
  from: string[];
}

export interface LinkCheck extends ProbeResult {
  refs: number;
  from: string[];
}

export interface QueueItem {
  url: string;
  depth: number;
  via: 'link' | 'sitemap';
}

export type Task = 'start' | 'robots' | 'sitemap' | 'llms' | 'http-redirect' | 'soft404' | 'pages' | 'links' | 'extras' | 'analyse' | 'finalize' | 'done';

export interface Checkpoint {
  v: 1;
  mode: ScanMode;
  scanId: string;
  startUrl: string;
  host: string;
  /** Tasks still to run, in order (the head is the next task). */
  plan: Task[];
  site: SiteData;
  queue: QueueItem[];
  seen: string[];
  /** True once sitemap URLs have been offered to the crawl queue. */
  sitemapSeeded: boolean;
  pages: PageDigest[];
  linkRefs: Record<string, LinkRef>;
  linkChecks: LinkCheck[];
  robotsBlocked: string[];
  counters: { requests: number; unitsDone: number; unitsPlanned: number; pagesFetched: number; activeMs: number; steps: number };
  startedAt: number | null;
  lastStepAt: number | null;
  limitsHit: string[];
  notes: string[];
  /** Why the scan is being wound down early (set by requestStop); the report is then labelled with this status. */
  stopReason: 'cancelled' | 'interrupted' | null;
  /** Check results produced so far by the chunked `analyse` task. */
  analysis: { results: CheckResult[]; pageIssues: Record<string, number>; next: number } | null;
  failure: string | null;
}

export interface EngineEvent {
  ts: number;
  stage: EventStage;
  status: EventStatus;
  message: string;
  evidence?: Record<string, unknown>;
}
