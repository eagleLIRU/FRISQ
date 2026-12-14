import { MODE_LIMITS, STEP_LIMITS, type ScanMode } from '../../shared/constants.js';
import { plural } from '../../shared/text.js';
import type { EventStage, ScanReport, ScanStatus } from '../../shared/types.js';
import { makeStepCtx, type EngineDeps, type StepCtx } from './context.js';
import { ANALYSE_CHUNK, finalizeScan, taskAnalyse } from './finalize.js';
import { countChecks } from './checks/index.js';
import { MODE_LABEL, taskHttpRedirect, taskLlms, taskRobots, taskSitemap, taskSoft404, taskStart } from './tasks-site.js';
import { STEP_INCOMPLETE, STEP_INCOMPLETE_MESSAGE, taskExtras, taskLinks, taskPages } from './tasks-crawl.js';
import type { Checkpoint, EngineEvent, SiteData, Task } from './types.js';

export { MODE_LABEL };
export const MAX_STEPS = 120;

const PLANS: Record<ScanMode, Task[]> = {
  quick: ['start', 'robots', 'sitemap', 'http-redirect', 'analyse', 'finalize'],
  deep: ['start', 'robots', 'sitemap', 'http-redirect', 'soft404', 'pages', 'links', 'extras', 'analyse', 'finalize'],
  ai: ['start', 'robots', 'sitemap', 'llms', 'http-redirect', 'pages', 'analyse', 'finalize'],
};

function emptySite(): SiteData {
  return {
    robots: { status: 'not_tested', url: '', httpStatus: null, contentType: '', bytes: 0, parsed: null, invalidLines: 0, truncated: false, groupCount: 0, sitemaps: [], aiBots: [], crawlDelaySec: null },
    sitemap: { status: 'not_tested', url: null, discoveredVia: null, httpStatus: null, kind: null, urlCount: 0, sample: [], offsite: 0, invalidLastmod: 0, invalidLocs: 0, lastmodCount: 0, childFetched: null, children: 0 },
    llms: { status: 'not_tested', url: null, httpStatus: null, bytes: 0 },
    httpRedirect: { tested: false, status: null, finalUrl: null, skippedReason: 'The http:// variant was not requested.' },
    soft404: { tested: false, probeUrl: null, status: null, hops: 0, finalUrl: null },
    sitemapProbes: [],
    canonicalProbes: [],
  };
}

export function createCheckpoint(scanId: string, mode: ScanMode, startUrl: string, host: string): Checkpoint {
  return {
    v: 1,
    mode,
    scanId,
    startUrl,
    host,
    plan: [...PLANS[mode]],
    site: emptySite(),
    queue: [],
    seen: [],
    sitemapSeeded: false,
    pages: [],
    linkRefs: {},
    linkChecks: [],
    robotsBlocked: [],
    counters: { requests: 0, unitsDone: 0, unitsPlanned: 0, pagesFetched: 0, activeMs: 0, steps: 0 },
    startedAt: null,
    lastStepAt: null,
    limitsHit: [],
    notes: [],
    stopReason: null,
    analysis: null,
    failure: null,
  };
}

const TASK_INFO: Record<Task, { stage: EventStage; label: string }> = {
  start: { stage: 'connect', label: 'Validating and fetching the start page' },
  robots: { stage: 'robots', label: 'Reading robots.txt' },
  sitemap: { stage: 'sitemap', label: 'Discovering the sitemap' },
  llms: { stage: 'llms', label: 'Looking for /llms.txt' },
  'http-redirect': { stage: 'connect', label: 'Checking http→https redirect' },
  soft404: { stage: 'crawl', label: 'Probing missing-page behaviour' },
  pages: { stage: 'crawl', label: 'Inspecting website pages' },
  links: { stage: 'links', label: 'Verifying internal links' },
  extras: { stage: 'links', label: 'Verifying sitemap and canonical targets' },
  analyse: { stage: 'analyse', label: 'Evaluating checks' },
  finalize: { stage: 'analyse', label: 'Calculating scores and saving the report' },
  done: { stage: 'done', label: 'Done' },
};

/** What the next advance() call will do — shown in the UI while that call is in flight. */
export function describeNext(cp: Checkpoint): { task: Task; stage: EventStage; label: string } | null {
  const task = cp.plan[0];
  if (!task) return null;
  const info = TASK_INFO[task];
  const lim = MODE_LIMITS[cp.mode];
  const label = task === 'pages' ? `${info.label} (${cp.counters.pagesFetched + 1} of ≤ ${lim.maxPages})` : info.label;
  return { task, stage: info.stage, label };
}

/** Measured work units: completed tasks vs. tasks known to remain. Never simulated. */
export function measureProgress(cp: Checkpoint): { done: number; planned: number; progress: number } {
  const lim = MODE_LIMITS[cp.mode];
  const fixedLeft = cp.plan.filter((t) => t !== 'pages' && t !== 'links' && t !== 'analyse').length;
  const analyseLeft = cp.plan.includes('analyse') ? Math.ceil((countChecks(cp.mode) - (cp.analysis?.next ?? 0)) / ANALYSE_CHUNK) : 0;
  let pagesLeft = 0;
  if (cp.plan.includes('pages')) {
    const room = Math.max(0, lim.maxPages - 1 - cp.counters.pagesFetched);
    const known = cp.pages.length === 0 ? room : Math.min(room, cp.queue.length);
    pagesLeft = Math.ceil(known / STEP_LIMITS.maxPagesPerStep) + 1;
  }
  let linksLeft = 0;
  if (cp.plan.includes('links')) {
    const fetched = new Set(cp.pages.map((p) => p.url));
    const candidates = Object.keys(cp.linkRefs).filter((u) => !fetched.has(u)).length;
    const todo = Math.max(0, Math.min(lim.maxLinkChecks - cp.linkChecks.length, candidates));
    linksLeft = Math.ceil(todo / STEP_LIMITS.maxLinkChecksPerStep) + 1;
  }
  const done = cp.counters.unitsDone;
  const planned = done + fixedLeft + pagesLeft + linksLeft + analyseLeft;
  return { done, planned, progress: planned === 0 ? 1 : Math.min(1, done / planned) };
}

export interface StepResult {
  cp: Checkpoint;
  events: EngineEvent[];
  /** True when the scan reached a terminal state in this step. */
  done: boolean;
  status: ScanStatus | null;
  report: ScanReport | null;
  progress: number;
}

function limitReached(cp: Checkpoint, why: string): void {
  if (!cp.limitsHit.includes(why)) cp.limitsHit.push(why);
  cp.queue = [];
  cp.plan = ['analyse', 'finalize'];
}

/**
 * Winds a scan down early (cancelled by the user, or abandoned for too long). No network is touched and no heavy work
 * happens here: the remaining bounded `analyse`/`finalize` steps evaluate whatever evidence exists and save a partial
 * report, and only then does the scan reach its terminal state.
 */
export function requestStop(cp: Checkpoint, reason: 'cancelled' | 'interrupted'): void {
  if (cp.stopReason !== null) return;
  cp.stopReason = reason;
  cp.queue = [];
  cp.plan = cp.pages.length > 0 ? ['analyse', 'finalize'] : ['finalize'];
}

export interface StepOptions {
  /**
   * Consecutive earlier attempts at this very step that never finished (0 = first try). A step that is killed by the hosting
   * platform (CPU limit, timeout) never saves its result, so the next call sees the same checkpoint with a higher count.
   * 1 = do less work, 2 = skip what keeps failing, 3 = give up on the part of the scan that cannot be completed.
   */
  attempts: number;
}

const MAX_DEGRADE_LEVEL = 3;
const SKIPPABLE: ReadonlySet<Task> = new Set<Task>(['robots', 'sitemap', 'llms', 'http-redirect', 'soft404', 'extras']);

interface TaskOutcome {
  report: ScanReport | null;
  status: ScanStatus | null;
}

function skipTask(c: StepCtx, task: Task): void {
  c.cp.plan.shift();
  const label = TASK_INFO[task].label;
  const why = `${label} was skipped: ${STEP_INCOMPLETE_MESSAGE}.`;
  if (!c.cp.limitsHit.includes(why)) c.cp.limitsHit.push(why);
  c.emit(TASK_INFO[task].stage, 'warn', why, { code: STEP_INCOMPLETE });
}

async function executeTask(c: StepCtx, task: Task): Promise<TaskOutcome> {
  const { cp } = c;
  if (c.level >= 2 && SKIPPABLE.has(task)) {
    skipTask(c, task);
    return { report: null, status: null };
  }
  switch (task) {
    case 'start':
      await taskStart(c);
      if (cp.plan[0] === 'start') cp.plan.shift();
      break;
    case 'robots':
      await taskRobots(c);
      cp.plan.shift();
      break;
    case 'sitemap':
      await taskSitemap(c);
      cp.plan.shift();
      break;
    case 'llms':
      await taskLlms(c);
      cp.plan.shift();
      break;
    case 'http-redirect':
      await taskHttpRedirect(c);
      cp.plan.shift();
      break;
    case 'soft404':
      await taskSoft404(c);
      cp.plan.shift();
      break;
    case 'pages':
      await taskPages(c);
      break;
    case 'links':
      await taskLinks(c);
      break;
    case 'extras':
      await taskExtras(c);
      cp.plan.shift();
      break;
    case 'analyse':
      taskAnalyse(c);
      break;
    case 'finalize':
    default: {
      const out = finalizeScan(c);
      cp.plan = [];
      const status = out.status;
      const hasPages = cp.pages.length > 0;
      c.emit(
        'done',
        status === 'completed' ? 'ok' : status === 'failed' ? 'error' : 'warn',
        status === 'completed'
          ? 'Audit completed'
          : status === 'partial'
            ? `Audit finished with limits reached; partial report (${plural(cp.limitsHit.length, 'limit')})`
            : status === 'failed'
              ? `Audit failed: ${cp.failure ?? 'the website could not be reached'}`
              : `Scan ${status === 'cancelled' ? 'cancelled' : 'interrupted (no activity for too long)'}${hasPages ? '. A partial report was saved from the evidence collected so far' : ' before any page was fetched'}`,
        { status, limitsHit: cp.limitsHit, pagesFetched: cp.pages.length },
      );
      return { report: out.report, status };
    }
  }
  return { report: null, status: null };
}

/** Ends a scan whose scoring or report step cannot be completed on this platform. Nothing partial is invented. */
function giveUp(c: StepCtx): TaskOutcome {
  const { cp } = c;
  cp.failure = 'The scan could not be completed: scoring repeatedly exceeded the hosting platform\'s per-request limits.';
  cp.plan = [];
  c.emit('done', 'error', `Audit failed: ${cp.failure}`, { status: 'failed', limitsHit: cp.limitsHit, pagesFetched: cp.pages.length });
  return { report: null, status: 'failed' };
}

/**
 * Executes exactly one bounded task of the scan (usually a handful of real HTTP requests) and returns the
 * updated checkpoint plus the events it produced. Safe to call repeatedly; each call is resumable.
 */
export async function runStep(cp: Checkpoint, deps: EngineDeps, opts: StepOptions = { attempts: 0 }): Promise<StepResult> {
  const lim = MODE_LIMITS[cp.mode];
  let level = Math.min(MAX_DEGRADE_LEVEL, Math.max(0, Math.floor(opts.attempts)));
  const t0 = deps.now();
  if (cp.lastStepAt !== null) cp.counters.activeMs += Math.min(t0 - cp.lastStepAt, 15_000);
  cp.counters.steps += 1;

  if (cp.plan[0] !== 'finalize' && cp.plan[0] !== 'analyse' && cp.stopReason === null) {
    if (level >= MAX_DEGRADE_LEVEL) {
      // Skipping did not get the scan unstuck: stop crawling and report on what was collected.
      limitReached(cp, 'Repeated hosting-platform limit failures interrupted the scan; the remaining work was skipped.');
      level = 1;
    } else if (cp.counters.activeMs > lim.maxDurationMs) limitReached(cp, `Time limit reached (${Math.round(lim.maxDurationMs / 1000)} s of scanning).`);
    else if (cp.counters.steps > MAX_STEPS) limitReached(cp, 'Step limit reached.');
    else if (lim.maxRequests - cp.counters.requests < 4) limitReached(cp, `Request budget reached (${lim.maxRequests} requests).`);
  }

  const c = makeStepCtx(cp, deps, level);
  const task = cp.plan[0] ?? 'finalize';
  const { report, status } = level >= MAX_DEGRADE_LEVEL && (task === 'analyse' || task === 'finalize') ? giveUp(c) : await executeTask(c, task);

  cp.counters.unitsDone += 1;
  cp.counters.requests += c.budget.used;
  cp.lastStepAt = deps.now();
  cp.counters.activeMs += Math.max(0, cp.lastStepAt - t0);
  if (report) report.durationMs = cp.counters.activeMs;
  const progress = status ? 1 : measureProgress(cp).progress;
  return { cp, events: c.events, done: status !== null, status, report, progress };
}


