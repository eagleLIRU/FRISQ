import type { IconName } from '../../components/win95/PixelIcon';

export const CATEGORIES: ReadonlyArray<{ name: string; icon: IconName }> = [
  { name: 'AI Visibility', icon: 'robot' },
  { name: 'Site Audits', icon: 'search' },
  { name: 'Technical SEO', icon: 'chart' },
  { name: 'Debugging', icon: 'code' },
  { name: 'Case Studies', icon: 'folder' },
  { name: 'Product Updates', icon: 'doc' },
];

export interface Post {
  slug: string;
  title: string;
  category: string;
  /** Short label shown on the card's title bar. */
  tag: string;
  icon: IconName;
  date: string;
  minutes: number;
  excerpt: string;
  /** Lines starting with "## " are sub-headings; every other entry is a paragraph. */
  body: string[];
}

export const POSTS: readonly Post[] = [
  {
    slug: 'whats-new-in-frisq',
    title: "What's New in FRISQ",
    category: 'Product Updates',
    tag: 'Product Updates',
    icon: 'update',
    date: 'Oct 12, 2026',
    minutes: 4,
    excerpt: 'Latest features, improvements and behind-the-scenes updates from the FRISQ team.',
    body: [
      'FRISQ Phase 1 is the first complete version: three scan modes, a live terminal, scored results, an AI Fix Studio, and a history you can re-scan and compare.',
      '## What you can do today',
      'Run a Quick, Deep or AI Visibility scan. The terminal shows real events from the backend as they happen, never a replay. Open the results to search, filter and sort every check, then send the failed ones to Fix Studio to get a repair prompt for ChatGPT, Claude, Cursor or Codex.',
      '## Recent changes',
      'Cancelling a scan now waits for the backend to wind down and keeps the evidence gathered so far. Daily scan limits are claimed atomically, so two scans started at the same moment cannot slip past the limit. A scan whose step keeps failing on the hosting platform skips that step and says so, instead of looping.',
      'Sitemaps listed in robots.txt are only fetched when they belong to the site you are scanning.',
    ],
  },
  {
    slug: 'a-developers-guide-to-ai-visibility-scans',
    title: "A Developer's Guide to AI Visibility Scans",
    category: 'AI Visibility',
    tag: 'AI Visibility',
    icon: 'robot',
    date: 'Oct 10, 2026',
    minutes: 6,
    excerpt: 'Learn how AI crawlers perceive your site, what factors influence visibility, and how to diagnose and fix content issues using FRISQ.',
    body: [
      'An AI Visibility scan checks whether AI crawlers can reach your pages and read what is on them. It does not predict whether any assistant will recommend or cite your site. Nobody can measure that from the outside.',
      '## What it looks at',
      'It reads robots.txt and reports the access rule that applies to each AI crawler it tracks, such as GPTBot, OAI-SearchBot and ClaudeBot. It looks for an optional /llms.txt file. It then fetches up to eight pages and checks whether the content is in the HTML the server sends.',
      '## Why server-rendered HTML matters',
      'FRISQ fetches HTML and does not run JavaScript. If a page is an empty shell until scripts run, most crawlers see the same empty shell. The scan flags this and marks the checks that depend on rendered content as untested, never as passed.',
      '## What to do with the result',
      'Fix the failed checks with the highest severity first, then run the scan again and use Compare to confirm each finding moved to resolved.',
    ],
  },
  {
    slug: 'common-technical-issues-that-hurt-ai-visibility',
    title: 'Common Technical Issues That Hurt AI Visibility',
    category: 'Technical SEO',
    tag: 'Technical SEO',
    icon: 'code',
    date: 'Oct 8, 2026',
    minutes: 8,
    excerpt: 'From broken canonical tags to inaccessible content, here are the most common issues FRISQ finds and how to fix them for better AI visibility.',
    body: [
      'Most problems that keep a page from being understood are ordinary technical faults. They are easy to miss because the page looks fine in a browser.',
      '## Blocked by robots.txt',
      'A rule like Disallow: / under User-agent: * tells every crawler to stay out. FRISQ reports it as a critical failure. It still analyses the one page you asked it to scan, but it does not request any other page the file disallows.',
      '## Content that needs JavaScript',
      'Single-page apps often send an almost empty document and fill it in later. Crawlers that do not run scripts see no headings, no text and no links.',
      '## Conflicting or missing signals',
      'More than one canonical tag, a canonical that points somewhere else, a missing title or description, and links that return errors all weaken how clearly a page describes itself. Each of these is a separate check, with the affected pages listed as evidence.',
    ],
  },
  {
    slug: 'monitoring-ai-crawlers-what-to-track-and-why',
    title: 'Monitoring AI Crawlers: What to Track and Why',
    category: 'AI Visibility',
    tag: 'AI Crawlers',
    icon: 'globe',
    date: 'Oct 6, 2026',
    minutes: 5,
    excerpt: 'Understand which AI crawlers are allowed on your site, how to read the access table, and what it means for your content strategy.',
    body: [
      'Crawler names, called user-agent tokens, are the only handle robots.txt gives you. Some are for training, some for search, some for fetching a page when a person asks about it.',
      '## Reading the access table',
      'FRISQ lists each AI crawler it tracks with its vendor, its purpose, and whether your robots.txt allows or blocks it. The source column tells you which rule decided: a rule for that crawler, the wildcard rule, or the default when no rule matches.',
      '## What to decide',
      'Blocking a training crawler and allowing a search crawler is a legitimate choice. The point of the table is that the choice is deliberate and not an accident of one broad rule.',
      'A scan reads your robots.txt once. It does not show who actually visited your site; that lives in your server logs.',
    ],
  },
  {
    slug: 'from-scan-to-fix-a-practical-workflow',
    title: 'From Scan to Fix: A Practical Workflow',
    category: 'Site Audits',
    tag: 'Site Fixes',
    icon: 'wrench',
    date: 'Oct 4, 2026',
    minutes: 7,
    excerpt: 'Turn your FRISQ scan results into a prioritized fix plan. Learn how to interpret scores, understand the impact, and ship improvements faster.',
    body: [
      '## 1. Scan',
      'Start with a Quick Scan to see the site-level basics, then run a Deep Scan for the whole crawl.',
      '## 2. Read the findings',
      'Findings are grouped by severity. Each one shows the evidence FRISQ collected and the pages it affects. Failed and warning checks count against the score; checks that could not be tested do not count as passed.',
      '## 3. Generate a repair prompt',
      'Select the findings you want to fix and open Fix Studio. It builds the prompt from local templates for ChatGPT, Claude, Cursor or Codex, with safeguards that tell the assistant what not to change. Text taken from your site is fenced off as untrusted content. You can edit the prompt, copy it, or download it as a Markdown file.',
      '## 4. Verify',
      'After you apply the changes, re-scan the same site against the earlier scan. Compare lists each finding as resolved, new or unchanged.',
    ],
  },
  {
    slug: 'case-study-a-robots-file-that-blocks-everything',
    title: 'Walkthrough: A robots.txt That Blocks Everything',
    category: 'Case Studies',
    tag: 'Case Study',
    icon: 'chart',
    date: 'Oct 2, 2026',
    minutes: 6,
    excerpt: 'A walkthrough on FRISQ\'s own test site: one line in robots.txt, one critical failure, and the steps to confirm the fix.',
    body: [
      'This is a walkthrough on a test site we run for FRISQ itself, not a customer story. It shows what a single bad line looks like in a scan.',
      '## The problem',
      'The site publishes a robots.txt with User-agent: * and Disallow: /. Every crawler is told to stay away from every page.',
      '## What FRISQ reports',
      'The scan analyses the start page, because you asked for it. It reports the robots.txt as a critical failure, which caps the overall score at 69. It does not request any page the file disallows, and it notes which URLs it skipped.',
      '## The fix and the check',
      'Replace the rule with Allow: / or list only the folders that should stay private. Then re-scan against the first scan: the critical finding moves to resolved and the score cap lifts.',
    ],
  },
  {
    slug: 'when-a-check-says-not-tested',
    title: 'When a Check Says "Not Tested"',
    category: 'Debugging',
    tag: 'Debugging',
    icon: 'code',
    date: 'Sep 30, 2026',
    minutes: 5,
    excerpt: 'Not tested is not the same as passed. Here is why a check might not run, and what to change so it does.',
    body: [
      'Every check ends in one of five states: passed, failed, warning, not tested or not applicable. Not tested means FRISQ had no evidence either way.',
      '## Common reasons',
      'The page could not be fetched. robots.txt disallowed it. The check needs rendered JavaScript. A scan limit, such as the page or request budget, ended the crawl first. Or the scan was cancelled before the check ran.',
      '## How it affects the score',
      'Checks that were not tested are never counted as passed. If fewer than half of the applicable checks could be tested, FRISQ shows no overall score at all, because a number built on little evidence would mislead.',
      '## What to try',
      'Read the evidence line on the check, fix the cause, and scan again. A Deep Scan covers more pages than a Quick Scan.',
    ],
  },
];

export const postBySlug = (slug: string | undefined): Post | undefined => POSTS.find((p) => p.slug === slug);

export const countIn = (category: string | null): number => (category ? POSTS.filter((p) => p.category === category).length : POSTS.length);

export function filterPosts(category: string | null, query: string): Post[] {
  const q = query.trim().toLowerCase();
  return POSTS.filter((p) => (!category || p.category === category) && (!q || `${p.title} ${p.excerpt} ${p.category} ${p.tag}`.toLowerCase().includes(q)));
}
