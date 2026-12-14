import { AI_BOTS, type AiBotPurpose } from '../../shared/ai-bots.js';

/** robots.txt parsing and matching following RFC 9309 semantics (longest match wins; Allow wins ties). */

export interface RobotsRule {
  type: 'allow' | 'disallow';
  path: string;
  line: number;
}
export interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
  crawlDelay: number | null;
}
export interface ParsedRobots {
  groups: RobotsGroup[];
  sitemaps: string[];
  invalidLines: number;
  totalLines: number;
  truncated: boolean;
}

const MAX_RULES = 2000;
const MAX_RULE_CHARS = 1024;
const MAX_SITEMAPS = 20;

export function parseRobots(text: string): ParsedRobots {
  const out: ParsedRobots = { groups: [], sitemaps: [], invalidLines: 0, totalLines: 0, truncated: false };
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  let current: RobotsGroup | null = null;
  let collectingAgents = false;
  let ruleCount = 0;
  lines.forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (line === '') return;
    out.totalLines++;
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) {
      out.invalidLines++;
      return;
    }
    const key = (m[1] ?? '').toLowerCase();
    const value = (m[2] ?? '').trim();
    switch (key) {
      case 'user-agent': {
        if (!current || !collectingAgents) {
          current = { agents: [], rules: [], crawlDelay: null };
          out.groups.push(current);
        }
        collectingAgents = true;
        if (value) current.agents.push(value.toLowerCase());
        break;
      }
      case 'allow':
      case 'disallow': {
        if (!current) {
          out.invalidLines++;
          return;
        }
        collectingAgents = false;
        if (ruleCount >= MAX_RULES) {
          out.truncated = true;
          return;
        }
        if (value.length > MAX_RULE_CHARS) {
          out.invalidLines++;
          return;
        }
        ruleCount++;
        current.rules.push({ type: key, path: value, line: i + 1 });
        break;
      }
      case 'crawl-delay': {
        if (!current) {
          out.invalidLines++;
          return;
        }
        collectingAgents = false;
        const n = Number(value);
        if (Number.isFinite(n) && n >= 0) current.crawlDelay = n;
        break;
      }
      case 'sitemap':
        if (/^https?:\/\//i.test(value) && out.sitemaps.length < MAX_SITEMAPS) out.sitemaps.push(value);
        break;
      default:
        // host, clean-param, noindex, … — recognised-looking but not part of RFC 9309; ignored without penalty.
        break;
    }
  });
  return out;
}

export interface MergedGroup {
  agents: string[];
  rules: RobotsRule[];
  crawlDelay: number | null;
  source: 'explicit' | 'wildcard' | 'none';
}

/** Selects (and merges) the group(s) that apply to a crawler product token. */
export function selectGroup(parsed: ParsedRobots, token: string): MergedGroup {
  const t = token.toLowerCase();
  const explicit = parsed.groups.filter((g) => g.agents.includes(t));
  const pick = explicit.length ? explicit : parsed.groups.filter((g) => g.agents.includes('*'));
  const source: MergedGroup['source'] = explicit.length ? 'explicit' : pick.length ? 'wildcard' : 'none';
  return {
    agents: pick.flatMap((g) => g.agents),
    rules: pick.flatMap((g) => g.rules),
    crawlDelay: pick.reduce<number | null>((acc, g) => g.crawlDelay ?? acc, null),
    source,
  };
}

/**
 * Matches a robots.txt rule path against a URL path + query. Supports `*` wildcards and a trailing `$` anchor.
 * Deliberately NOT a regular expression: rules come from an untrusted file, and a pattern such as `/*a*a*a*b` makes a
 * backtracking regex take exponential time. Greedy left-most matching of each literal segment is correct for prefix
 * patterns and runs in O(rule length × path length) at worst.
 */
function ruleMatches(rulePath: string, target: string): boolean {
  let p = rulePath;
  let anchored = false;
  if (p.endsWith('$')) {
    anchored = true;
    p = p.slice(0, -1);
  }
  // Percent-encode non-ASCII so rules written in UTF-8 match WHATWG-normalised URL paths.
  p = p.replace(/[\u0080-￿]/g, (c) => encodeURIComponent(c));
  const parts = p.split('*');
  const first = parts[0] ?? '';
  if (parts.length === 1) return anchored ? target === first : target.startsWith(first);
  if (!target.startsWith(first)) return false;
  let pos = first.length;
  for (let i = 1; i < parts.length - 1; i++) {
    const part = parts[i] ?? '';
    if (part === '') continue;
    const at = target.indexOf(part, pos);
    if (at < 0) return false;
    pos = at + part.length;
  }
  const last = parts[parts.length - 1] ?? '';
  if (last === '') return true; // trailing "*" absorbs the rest of the path
  if (anchored) return target.length - last.length >= pos && target.endsWith(last);
  return target.indexOf(last, pos) >= 0;
}

export interface RobotsDecision {
  allowed: boolean;
  rule: RobotsRule | null;
  source: MergedGroup['source'];
}

/** Evaluates whether `token` may fetch `url` (matched against path + query). */
export function evaluateRobots(parsed: ParsedRobots, token: string, url: string): RobotsDecision {
  const group = selectGroup(parsed, token);
  let target: string;
  try {
    const u = new URL(url);
    target = u.pathname + u.search;
  } catch {
    return { allowed: true, rule: null, source: group.source };
  }
  let best: RobotsRule | null = null;
  for (const rule of group.rules) {
    if (rule.path === '') continue; // "Disallow:" with no value allows everything
    if (!ruleMatches(rule.path, target)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.type === 'allow')) best = rule;
  }
  return { allowed: best ? best.type === 'allow' : true, rule: best, source: group.source };
}

export function crawlDelayFor(parsed: ParsedRobots, token: string): number | null {
  return selectGroup(parsed, token).crawlDelay;
}

export interface AiBotAccessRow {
  token: string;
  vendor: string;
  purpose: AiBotPurpose;
  access: 'allowed' | 'blocked' | 'partial';
  source: 'explicit' | 'wildcard' | 'none';
  /** The rule that blocks access to "/", when blocked. */
  rule?: string;
}

/** For every known AI crawler token, derive what robots.txt says about access to the site root. */
export function aiBotAccess(parsed: ParsedRobots): AiBotAccessRow[] {
  return AI_BOTS.map((bot) => {
    const group = selectGroup(parsed, bot.token);
    const root = evaluateRobots(parsed, bot.token, 'https://x.invalid/');
    const restrictive = group.rules.some((r) => r.type === 'disallow' && r.path !== '');
    let access: AiBotAccessRow['access'] = 'allowed';
    if (!root.allowed) access = 'blocked';
    else if (restrictive) access = 'partial';
    const row: AiBotAccessRow = { token: bot.token, vendor: bot.vendor, purpose: bot.purpose, access, source: group.source };
    if (root.rule && !root.allowed) row.rule = `Disallow: ${root.rule.path}`;
    return row;
  });
}
