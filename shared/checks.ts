import type { ScanMode } from './constants.js';
import type { Category, CheckDefinition } from './types.js';

/**
 * The check registry. Every score FRISQ reports is computed from these definitions (scoring v1.0.0).
 * Weights are relative within a category; `weight: 0` marks informational checks that are shown but never scored.
 */

const Q: readonly ScanMode[] = ['quick', 'deep', 'ai'];
const DEEP: readonly ScanMode[] = ['deep'];
const DEEP_AI: readonly ScanMode[] = ['deep', 'ai'];
const AI: readonly ScanMode[] = ['ai'];

export const CATEGORY_LABELS: Record<Category, string> = {
  crawlability: 'Crawlability',
  indexability: 'Indexability',
  structured_data: 'Structured data',
  content: 'Content organisation',
  accessibility: 'Technical accessibility',
  technical: 'Technical quality',
  ai_readiness: 'AI crawler readiness',
};

export const CATEGORY_ORDER: readonly Category[] = ['crawlability', 'indexability', 'structured_data', 'content', 'accessibility', 'technical', 'ai_readiness'];

/** Category weights used to combine category scores into the overall score, per scan mode. */
export const CATEGORY_WEIGHTS: Record<ScanMode, Record<Category, number>> = {
  quick: { crawlability: 22, indexability: 24, structured_data: 10, content: 14, accessibility: 0, technical: 30, ai_readiness: 0 },
  deep: { crawlability: 20, indexability: 18, structured_data: 10, content: 12, accessibility: 18, technical: 22, ai_readiness: 0 },
  ai: { crawlability: 12, indexability: 12, structured_data: 15, content: 10, accessibility: 3, technical: 6, ai_readiness: 42 },
};

export const CHECKS: readonly CheckDefinition[] = [
  // ───────────────────────────── Crawlability ─────────────────────────────
  {
    id: 'crawl.reachable', category: 'crawlability', title: 'Website is reachable and returns a successful response', weight: 10, modes: Q, scope: 'site', severity: 'critical',
    summary: 'The start URL, after redirects, answers with an HTTP 2xx status.',
    why: 'If the page does not return a successful response, neither visitors nor search and AI crawlers can use it.',
    fix: 'Make the URL return HTTP 200 (or redirect once to a URL that does). Investigate server errors, firewall or bot-blocking rules, and DNS/hosting problems.',
    verify: 'Run `curl -I -L <url>` and confirm the final status is 200, then re-run this FRISQ scan.',
    confidence: 'confirmed',
  },
  {
    id: 'crawl.redirects', category: 'crawlability', title: 'Redirect behaviour is short and clean', weight: 4, modes: Q, scope: 'site', severity: 'medium',
    summary: 'The redirect chain from the start URL is at most one hop, with no loops.',
    why: 'Each redirect adds latency and dilutes crawl budget; long chains or loops can stop crawlers from reaching the page.',
    fix: 'Point links, sitemaps and canonical tags directly at the final URL and collapse multi-step redirects into a single 301.',
    verify: 'Run `curl -sIL -o /dev/null -w "%{num_redirects}" <url>` and confirm 0 or 1 redirects.',
    confidence: 'confirmed',
  },
  {
    id: 'crawl.robots-txt', category: 'crawlability', title: 'robots.txt is present and well-formed', weight: 4, modes: Q, scope: 'site', severity: 'medium',
    summary: 'A /robots.txt file exists, returns plain text and contains valid directives.',
    why: 'robots.txt tells crawlers what they may fetch and where the sitemap lives. A server error on robots.txt can make crawlers back off entirely.',
    fix: 'Serve a plain-text /robots.txt (HTTP 200) with valid User-agent / Allow / Disallow / Sitemap lines. Remove malformed lines.',
    verify: 'Open /robots.txt in a browser, confirm it is plain text, and validate it with a robots.txt tester.',
    confidence: 'confirmed',
  },
  {
    id: 'crawl.robots-allows', category: 'crawlability', title: 'robots.txt does not block the site from crawlers', weight: 8, modes: Q, scope: 'site', severity: 'critical',
    summary: 'The start URL is allowed for generic crawlers (*) and Googlebot.',
    why: 'A blanket `Disallow: /` keeps the whole site out of search results and AI answer engines.',
    fix: 'Remove or narrow the `Disallow` rule that matches the start URL (commonly `Disallow: /` left over from staging).',
    verify: 'Re-fetch /robots.txt and test the URL with a robots.txt tester for user-agents * and Googlebot.',
    confidence: 'confirmed',
  },
  {
    id: 'crawl.sitemap', category: 'crawlability', title: 'XML sitemap is discoverable and valid', weight: 4, modes: Q, scope: 'site', severity: 'medium',
    summary: 'A sitemap is declared in robots.txt or served at /sitemap.xml, and parses as a valid urlset or index.',
    why: 'Sitemaps help crawlers find every important URL, especially on large or poorly interlinked sites.',
    fix: 'Publish an XML sitemap at /sitemap.xml and add `Sitemap: https://your-site/sitemap.xml` to robots.txt. Include only canonical, indexable URLs.',
    verify: 'Fetch the sitemap URL, confirm it is valid XML with <urlset> or <sitemapindex>, and submit it in search-engine webmaster tools.',
    confidence: 'confirmed',
  },
  {
    id: 'crawl.sitemap-health', category: 'crawlability', title: 'Sitemap URLs are healthy', weight: 3, modes: DEEP, scope: 'site', severity: 'medium',
    summary: 'A sample of sitemap URLs belongs to this site and answers with HTTP 200; lastmod values are valid.',
    why: 'Sitemaps that list redirecting, missing or off-site URLs waste crawl budget and reduce trust in the sitemap.',
    fix: 'Regenerate the sitemap from your canonical, indexable, 200-status URLs only, and use valid W3C date formats for lastmod.',
    verify: 'Spot-check sitemap URLs with `curl -I` and re-run the scan.',
    confidence: 'confirmed', limitation: 'Only a bounded sample of sitemap URLs is requested, not every entry.',
  },
  {
    id: 'crawl.broken-links', category: 'crawlability', title: 'No broken internal links', weight: 8, modes: DEEP, scope: 'site', severity: 'high',
    summary: 'Internal links found on examined pages resolve without 4xx/5xx errors.',
    why: 'Broken links frustrate visitors, waste crawl budget, and signal a poorly maintained site.',
    fix: 'Update or remove links that point to missing pages, or restore the missing pages / add 301 redirects to the best replacement.',
    verify: 'Re-run a Deep Scan and confirm the listed URLs no longer return 4xx/5xx; check server logs for remaining 404 referrers.',
    confidence: 'confirmed', limitation: 'Only internal links discovered on examined pages (up to the link-check limit) are tested; external links are not.',
  },
  {
    id: 'crawl.redirected-links', category: 'crawlability', title: 'Internal links point directly at final URLs', weight: 2, modes: DEEP, scope: 'site', severity: 'low',
    summary: 'Internal links do not need to be redirected to reach their destination.',
    why: 'Linking to URLs that redirect adds an unnecessary request for every visitor and crawler.',
    fix: 'Update internal links to use the final destination URL (including https, preferred host and trailing-slash convention).',
    verify: 'Re-run a Deep Scan and confirm the affected links return 200 directly.',
    confidence: 'confirmed',
  },
  {
    id: 'crawl.internal-linking', category: 'crawlability', title: 'Pages link onward to other pages', weight: 3, modes: DEEP, scope: 'page', severity: 'low',
    summary: 'Each examined page contains at least one internal link to another page.',
    why: 'Pages without outgoing internal links are dead ends for crawlers and users, and weaken site structure.',
    fix: 'Add contextual links, navigation or related-content links so every page leads to other relevant pages.',
    verify: 'Re-run a Deep Scan and confirm the pages now report internal links.',
    confidence: 'confirmed',
  },
  {
    id: 'crawl.soft-404', category: 'crawlability', title: 'Missing pages return a real 404 status', weight: 3, modes: DEEP, scope: 'site', severity: 'medium',
    summary: 'A deliberately non-existent URL returns HTTP 404/410 rather than 200 or a redirect to the homepage.',
    why: 'Servers that answer 200 for missing pages ("soft 404s") create endless duplicate URLs for crawlers to index.',
    fix: 'Configure the server or framework to return HTTP 404 (or 410) for unknown URLs and render a custom not-found page.',
    verify: 'Run `curl -I <site>/this-page-does-not-exist` and confirm the status is 404.',
    confidence: 'confirmed',
  },

  // ───────────────────────────── Indexability ─────────────────────────────
  {
    id: 'idx.noindex', category: 'indexability', title: 'Pages are not blocked from indexing', weight: 9, modes: Q, scope: 'page', severity: 'critical',
    summary: 'Pages do not carry a noindex directive in the robots meta tag or X-Robots-Tag header.',
    why: 'A noindex directive removes a page from search results. It is often left in place accidentally after staging or a redesign.',
    fix: 'Remove `noindex` from the robots meta tag and X-Robots-Tag header on pages that should be searchable.',
    verify: 'View source / `curl -I` the page and confirm there is no noindex, then request re-indexing in webmaster tools.',
    confidence: 'confirmed',
  },
  {
    id: 'idx.title', category: 'indexability', title: 'Pages have a descriptive <title>', weight: 8, modes: Q, scope: 'page', severity: 'high',
    summary: 'Each page has exactly one non-empty title between 10 and 60 characters (up to 70 tolerated).',
    why: 'The title is the main headline in search results, browser tabs and AI citations; missing or generic titles hurt click-through and understanding.',
    fix: 'Give every page a unique, descriptive <title> that leads with the page topic and ends with the brand, ideally 30–60 characters.',
    verify: 'View source and confirm a single <title> of suitable length; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'idx.description', category: 'indexability', title: 'Pages have a meta description', weight: 6, modes: Q, scope: 'page', severity: 'medium',
    summary: 'Each page has one meta description of roughly 70–160 characters.',
    why: 'Descriptions frequently become the snippet shown in search results and link previews.',
    fix: 'Add a unique <meta name="description" content="…"> that summarises the page in 70–160 characters.',
    verify: 'View source and confirm exactly one meta description with suitable length; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'idx.canonical', category: 'indexability', title: 'Canonical URL is declared correctly', weight: 6, modes: Q, scope: 'page', severity: 'medium',
    summary: 'Each page declares one absolute canonical URL on the same site.',
    why: 'Canonical tags consolidate duplicate URLs. Missing, duplicated or cross-site canonicals can split ranking signals or deindex the page.',
    fix: 'Add a single `<link rel="canonical" href="https://…">` pointing at the preferred absolute URL of the page on this site.',
    verify: 'View source and confirm one canonical link that matches the preferred URL; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'idx.canonical-target', category: 'indexability', title: 'Canonical targets are healthy', weight: 3, modes: DEEP, scope: 'page', severity: 'medium',
    summary: 'Canonical URLs that point at a different page resolve with HTTP 200 and are not noindex.',
    why: 'A canonical pointing at a redirecting, missing or noindex page tells search engines to drop the original.',
    fix: 'Point canonicals at live, indexable, 200-status URLs.',
    verify: 'Fetch each canonical target with `curl -I` and confirm 200; re-run the scan.',
    confidence: 'confirmed', limitation: 'Canonical targets outside the examined pages are not fetched; those are reported as untested.',
  },
  {
    id: 'idx.duplicate-titles', category: 'indexability', title: 'Page titles are unique', weight: 4, modes: DEEP, scope: 'site', severity: 'medium',
    summary: 'No two examined pages share the same <title>.',
    why: 'Duplicate titles make pages indistinguishable in search results and can indicate duplicate content.',
    fix: 'Write a distinct title for each page reflecting its specific topic.',
    verify: 'Re-run a Deep Scan and confirm no duplicate titles are reported.',
    confidence: 'confirmed',
  },
  {
    id: 'idx.duplicate-descriptions', category: 'indexability', title: 'Meta descriptions are unique', weight: 2, modes: DEEP, scope: 'site', severity: 'low',
    summary: 'No two examined pages share the same meta description.',
    why: 'Repeated descriptions give search engines no page-specific summary to show.',
    fix: 'Write page-specific descriptions, or omit the tag and let search engines generate a snippet if you cannot.',
    verify: 'Re-run a Deep Scan and confirm no duplicate descriptions are reported.',
    confidence: 'confirmed',
  },

  // ───────────────────────────── Structured data ─────────────────────────────
  {
    id: 'sd.present', category: 'structured_data', title: 'Structured data is present', weight: 5, modes: Q, scope: 'page', severity: 'medium',
    summary: 'The start page (and other examined pages) contain JSON-LD or microdata describing their content.',
    why: 'Structured data (schema.org) gives machines an explicit description of the organisation, products, articles and more, and can enable rich results.',
    fix: 'Add JSON-LD for the page type (Organization/WebSite on the homepage, Article, Product, FAQPage, etc.) following schema.org.',
    verify: 'Validate the page with the Schema.org validator or Google Rich Results Test, then re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'sd.valid-json', category: 'structured_data', title: 'JSON-LD blocks are valid JSON', weight: 6, modes: Q, scope: 'page', severity: 'high',
    summary: 'Every <script type="application/ld+json"> block parses as JSON.',
    why: 'A syntax error makes the whole block unreadable, so the data is silently ignored.',
    fix: 'Fix the JSON syntax (trailing commas, unescaped quotes, stray HTML) in the listed JSON-LD blocks.',
    verify: 'Paste the block into a JSON validator, then re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'sd.context-type', category: 'structured_data', title: 'JSON-LD declares schema.org @context and @type', weight: 3, modes: DEEP_AI, scope: 'page', severity: 'low',
    summary: 'Parsed JSON-LD uses a schema.org @context and each entity declares an @type.',
    why: 'Without @context and @type, consumers cannot tell what kind of entity the data describes.',
    fix: 'Add `"@context": "https://schema.org"` and a specific `"@type"` to each JSON-LD entity.',
    verify: 'Validate with the Schema.org validator and re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'sd.consistency', category: 'structured_data', title: 'Structured data is consistent across pages', weight: 4, modes: DEEP_AI, scope: 'site', severity: 'medium',
    summary: 'Organisation / website entities use the same name and URL on every examined page.',
    why: 'Conflicting entity details confuse search and AI systems about who the site belongs to.',
    fix: 'Generate Organization/WebSite JSON-LD from a single source so name, url and logo are identical everywhere.',
    verify: 'Re-run the scan and confirm entity names and URLs match across pages.',
    confidence: 'confirmed',
  },
  {
    id: 'sd.open-graph', category: 'structured_data', title: 'Open Graph metadata is complete', weight: 2, modes: DEEP_AI, scope: 'page', severity: 'low',
    summary: 'Pages declare og:title, og:description and og:image.',
    why: 'Open Graph tags control how links are previewed on social platforms, chat apps and many AI assistants.',
    fix: 'Add og:title, og:description, og:image (and og:url) meta tags to each page.',
    verify: 'Check the page in a link-preview debugger and re-run the scan.',
    confidence: 'confirmed',
  },

  // ───────────────────────────── Content organisation ─────────────────────────────
  {
    id: 'content.h1', category: 'content', title: 'Each page has a single H1', weight: 6, modes: Q, scope: 'page', severity: 'medium',
    summary: 'Exactly one non-empty <h1> per page.',
    why: 'The H1 states the page topic for users, search engines and AI summarisers. Missing or multiple H1s blur the main topic.',
    fix: 'Use exactly one <h1> describing the page, and demote other top-level headings to <h2>.',
    verify: 'Inspect the headings outline (browser dev-tools or an outline extension) and re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'content.heading-hierarchy', category: 'content', title: 'Headings follow a logical hierarchy', weight: 4, modes: Q, scope: 'page', severity: 'low',
    summary: 'Heading levels do not skip (for example h2 → h4) and the first heading is an H1 or H2.',
    why: 'A coherent outline helps screen-reader users navigate and helps machines understand section structure.',
    fix: 'Nest headings sequentially (h1 → h2 → h3) and choose levels by structure, not by font size.',
    verify: 'Inspect the headings outline and re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'content.empty-headings', category: 'content', title: 'No empty headings', weight: 2, modes: DEEP_AI, scope: 'page', severity: 'low',
    summary: 'Heading elements contain text.',
    why: 'Empty headings add noise to the page outline and confuse assistive technology.',
    fix: 'Remove empty heading tags or give them meaningful text.',
    verify: 'Re-run the scan and confirm no empty headings are reported.',
    confidence: 'confirmed',
  },
  {
    id: 'content.thin-content', category: 'content', title: 'Pages contain enough readable text', weight: 4, modes: DEEP_AI, scope: 'page', severity: 'medium',
    summary: 'Server-delivered HTML contains at least ~150 words of visible text (pages under 50 words are flagged more strongly).',
    why: 'Very little text gives search and AI systems almost nothing to understand or quote.',
    fix: 'Add substantive, original copy that explains the page topic; ensure it is present in the HTML response, not only added by JavaScript.',
    verify: 'View source (not the rendered DOM) and confirm the text is present; re-run the scan.',
    confidence: 'confirmed', limitation: 'Counts visible text in the HTML as served; text added later by JavaScript is not seen.',
  },
  {
    id: 'content.landmarks', category: 'content', title: 'Pages use semantic landmarks', weight: 3, modes: DEEP_AI, scope: 'page', severity: 'low',
    summary: 'Pages include a <main> landmark plus navigation or header/footer landmarks.',
    why: 'Landmarks let assistive technology and content extractors jump straight to the main content.',
    fix: 'Wrap primary content in <main> and use <header>, <nav> and <footer> for page chrome.',
    verify: 'Inspect the accessibility tree in browser dev-tools and re-run the scan.',
    confidence: 'confirmed',
  },

  // ───────────────────────────── Technical accessibility ─────────────────────────────
  {
    id: 'a11y.lang', category: 'accessibility', title: 'Page language is declared', weight: 4, modes: DEEP_AI, scope: 'page', severity: 'medium',
    summary: 'The <html> element has a valid lang attribute.',
    why: 'Screen readers use lang to pick pronunciation, and search/AI systems use it to match content to audiences.',
    fix: 'Add `lang="en"` (or the correct BCP 47 code) to the <html> element.',
    verify: 'View source and confirm `<html lang="…">`; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'a11y.viewport', category: 'accessibility', title: 'Mobile viewport is configured and zoomable', weight: 5, modes: DEEP, scope: 'page', severity: 'high',
    summary: 'A viewport meta tag with width=device-width exists and does not disable zooming.',
    why: 'Without a viewport tag pages render zoomed-out on phones; disabling zoom blocks low-vision users (WCAG 1.4.4).',
    fix: 'Add `<meta name="viewport" content="width=device-width, initial-scale=1">` and remove `user-scalable=no` / `maximum-scale=1`.',
    verify: 'Open the page on a phone or device emulator and pinch-zoom; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'a11y.img-alt', category: 'accessibility', title: 'Images have alternative text', weight: 6, modes: DEEP, scope: 'page', severity: 'high',
    summary: 'Every <img> has an alt attribute (empty alt is accepted for decorative images).',
    why: 'Missing alt text makes images invisible to screen-reader users and to crawlers that read alt text.',
    fix: 'Add concise alt text to informative images, and `alt=""` to purely decorative ones.',
    verify: 'Inspect the images in dev-tools and re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'a11y.link-names', category: 'accessibility', title: 'Links have accessible names', weight: 5, modes: DEEP, scope: 'page', severity: 'medium',
    summary: 'Every link has visible text, an aria-label, a title, or an image with alt text.',
    why: 'Links with no name are announced as just "link", leaving assistive-technology users guessing.',
    fix: 'Give icon-only links an aria-label or visually-hidden text describing the destination.',
    verify: 'Tab through the page with a screen reader or inspect the accessibility tree; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'a11y.form-labels', category: 'accessibility', title: 'Form fields have labels', weight: 5, modes: DEEP, scope: 'page', severity: 'medium',
    summary: 'Inputs, selects and textareas have an associated <label>, aria-label or aria-labelledby.',
    why: 'Unlabelled fields cannot be understood by screen-reader users, and placeholders alone are not labels.',
    fix: 'Associate each field with a <label for="id"> or add aria-label / aria-labelledby.',
    verify: 'Click each label to confirm it focuses its field; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'a11y.button-names', category: 'accessibility', title: 'Buttons have accessible names', weight: 3, modes: DEEP, scope: 'page', severity: 'medium',
    summary: 'Buttons contain text or an aria-label.',
    why: 'Icon-only buttons without a name are announced as "button" and cannot be told apart.',
    fix: 'Add visible text or an aria-label describing the action.',
    verify: 'Inspect the accessibility tree and re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'a11y.skip-link', category: 'accessibility', title: 'A skip-to-content link is provided', weight: 1, modes: DEEP, scope: 'page', severity: 'low',
    summary: 'The first link on pages with navigation jumps to the main content.',
    why: 'Keyboard users otherwise tab through the entire navigation on every page.',
    fix: 'Add a visually-hidden-until-focused "Skip to main content" link as the first focusable element.',
    verify: 'Press Tab once on the page and confirm the skip link appears; re-run the scan.',
    confidence: 'heuristic', limitation: 'Detects a first link starting with # whose text mentions skip / main content.',
  },

  // ───────────────────────────── Technical quality ─────────────────────────────
  {
    id: 'tech.https', category: 'technical', title: 'Site is served over HTTPS', weight: 10, modes: Q, scope: 'site', severity: 'critical',
    summary: 'The final URL uses https:.',
    why: 'HTTPS protects visitors, is a ranking signal, and browsers warn on plain HTTP pages.',
    fix: 'Install a TLS certificate (free via Let\'s Encrypt or your host) and serve the whole site over HTTPS.',
    verify: 'Open the site in a browser and confirm a padlock; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'tech.http-redirect', category: 'technical', title: 'HTTP redirects to HTTPS', weight: 5, modes: Q, scope: 'site', severity: 'high',
    summary: 'Requesting http://<host>/ redirects to the https:// version.',
    why: 'Visitors who type or follow an http:// link should land on the secure site, and only one version should be indexed.',
    fix: 'Add a site-wide 301 redirect from http:// to https:// at the server, CDN or host.',
    verify: 'Run `curl -I http://<host>/` and confirm a 301 to https://; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'tech.mixed-content', category: 'technical', title: 'No mixed content', weight: 5, modes: DEEP, scope: 'page', severity: 'high',
    summary: 'HTTPS pages do not load images, scripts, frames or media over http://.',
    why: 'Browsers block or warn about insecure subresources on secure pages and the padlock may be lost.',
    fix: 'Change http:// resource URLs to https:// (or protocol-relative / root-relative paths).',
    verify: 'Open the browser console on the page and confirm no mixed-content warnings; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'tech.hsts', category: 'technical', title: 'HSTS header is set', weight: 3, modes: DEEP, scope: 'site', severity: 'medium',
    summary: 'The HTTPS response includes Strict-Transport-Security with a meaningful max-age.',
    why: 'HSTS forces browsers to use HTTPS and protects against downgrade attacks.',
    fix: 'Send `Strict-Transport-Security: max-age=31536000; includeSubDomains` (only once HTTPS works everywhere).',
    verify: 'Run `curl -I https://<host>/` and look for the header; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'tech.security-headers', category: 'technical', title: 'Core security headers are present', weight: 5, modes: DEEP, scope: 'site', severity: 'medium',
    summary: 'X-Content-Type-Options, clickjacking protection (X-Frame-Options or CSP frame-ancestors), Referrer-Policy and Content-Security-Policy.',
    why: 'These headers reduce exposure to MIME-sniffing, clickjacking, referrer leakage and injected scripts.',
    fix: 'Send `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a frame-ancestors policy and a tuned Content-Security-Policy.',
    verify: 'Run `curl -I https://<host>/` and check the headers, or use a security-header scanner; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'tech.response-time', category: 'technical', title: 'Server responds quickly', weight: 3, modes: Q, scope: 'site', severity: 'low',
    summary: 'Time to fetch the start page HTML (headers and body) from the FRISQ edge.',
    why: 'Slow responses hurt users and crawl rate.',
    fix: 'Enable caching / a CDN, reduce server-side work, and compress responses.',
    verify: 'Re-run the scan or use `curl -w "%{time_total}"` from several locations.',
    confidence: 'heuristic', limitation: 'Single measurement from one Cloudflare edge location, including network latency; not a real-user metric.',
  },
  {
    id: 'tech.page-weight', category: 'technical', title: 'HTML documents are a reasonable size', weight: 2, modes: DEEP, scope: 'page', severity: 'low',
    summary: 'HTML responses are under ~500 KB (and never truncated by FRISQ at 1 MB).',
    why: 'Very large documents are slow to download and parse and can exceed crawler size limits.',
    fix: 'Paginate or lazy-load long content, remove inlined data blobs, and minify HTML.',
    verify: 'Check the document size in dev-tools Network panel; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'tech.info-disclosure', category: 'technical', title: 'Server does not expose version details', weight: 1, modes: DEEP, scope: 'site', severity: 'low',
    summary: 'Server and X-Powered-By headers do not reveal software versions.',
    why: 'Version strings help attackers pick known exploits.',
    fix: 'Remove or genericise Server / X-Powered-By headers in the web server or framework configuration.',
    verify: 'Run `curl -I` and confirm the headers no longer show versions.',
    confidence: 'confirmed',
  },
  {
    id: 'tech.charset', category: 'technical', title: 'Character encoding is declared', weight: 2, modes: DEEP, scope: 'page', severity: 'low',
    summary: 'A charset is declared in the Content-Type header or a <meta charset> tag.',
    why: 'Without a declared encoding, browsers may guess wrong and garble non-ASCII text.',
    fix: 'Add `<meta charset="utf-8">` near the top of <head> and/or `charset=utf-8` in the Content-Type header.',
    verify: 'View source and confirm the declaration; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'tech.technologies', category: 'technical', title: 'Publicly visible technology indicators', weight: 0, modes: DEEP, scope: 'site', severity: 'info',
    summary: 'Platform and framework hints visible in headers, meta tags and asset URLs.',
    why: 'Knowing the stack helps tailor fixes; visible indicators are also what any visitor or scanner can see.',
    fix: 'No action required. Informational only.',
    verify: 'Not applicable.',
    confidence: 'heuristic', limitation: 'Based on public signatures only; absence of a signature does not prove a technology is unused.',
  },

  // ───────────────────────────── AI crawler readiness ─────────────────────────────
  {
    id: 'ai.robots-search-bots', category: 'ai_readiness', title: 'AI search & assistant crawlers are not blocked in robots.txt', weight: 9, modes: AI, scope: 'site', severity: 'high',
    summary: 'Search and user-action AI crawlers (e.g. OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User, DuckAssistBot) may access the site root.',
    why: 'These crawlers fetch pages to answer user questions. If robots.txt blocks them, those assistants cannot read or cite the site.',
    fix: 'Remove `Disallow` rules that match these user-agents (or add an explicit `Allow: /`) if you want AI assistants to be able to access your content.',
    verify: 'Re-fetch /robots.txt and confirm the listed user-agents are allowed; re-run the scan.',
    confidence: 'confirmed', limitation: 'robots.txt expresses intent; FRISQ cannot confirm any specific AI product obeys it or actually crawls or cites the site.',
  },
  {
    id: 'ai.robots-training-bots', category: 'ai_readiness', title: 'AI training crawler policy (informational)', weight: 0, modes: AI, scope: 'site', severity: 'info',
    summary: 'What robots.txt says about AI training crawlers such as GPTBot, ClaudeBot, Google-Extended and CCBot.',
    why: 'Allowing or blocking training crawlers is a business decision; FRISQ reports it without scoring it.',
    fix: 'No action required unless the policy does not match your intent.',
    verify: 'Not applicable.',
    confidence: 'confirmed',
  },
  {
    id: 'ai.meta-directives', category: 'ai_readiness', title: 'Pages do not restrict snippets, indexing or AI use', weight: 6, modes: AI, scope: 'page', severity: 'high',
    summary: 'Robots meta tags and X-Robots-Tag headers do not contain noindex, nosnippet, max-snippet:0 or noai/noimageai.',
    why: 'These directives stop or limit search and AI systems from indexing, quoting or using the page.',
    fix: 'Remove restrictive directives from pages you want discoverable and quotable (keep them on private or low-value pages).',
    verify: 'View source and `curl -I` the page, then re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'ai.server-rendered', category: 'ai_readiness', title: 'Main content is present in the server-delivered HTML', weight: 9, modes: AI, scope: 'page', severity: 'high',
    summary: 'The HTML response contains the page text (not just an empty JavaScript app shell).',
    why: 'Many AI and search crawlers read the initial HTML and do not run JavaScript. Content that only appears after client-side rendering may be invisible to them.',
    fix: 'Use server-side rendering or static generation so the main content, headings and links are in the initial HTML.',
    verify: 'Run `curl <url>` (no JavaScript) and confirm the main text is in the response; re-run the scan.',
    confidence: 'confirmed', limitation: 'FRISQ fetches raw HTML only and cannot render JavaScript, so it cannot tell what a JavaScript-capable crawler would eventually see.',
  },
  {
    id: 'ai.js-dependence', category: 'ai_readiness', title: 'Content does not appear to depend heavily on JavaScript', weight: 3, modes: AI, scope: 'page', severity: 'low',
    summary: 'Heuristic indicators: framework root containers, "enable JavaScript" notices, and script-heavy pages with little text.',
    why: 'Heavy client-side dependence increases the risk that crawlers see an incomplete page.',
    fix: 'Pre-render critical content and provide meaningful HTML fallback.',
    verify: 'Compare `curl` output with the rendered page and re-run the scan.',
    confidence: 'heuristic', limitation: 'Heuristic indicators only; rendering is not performed.',
  },
  {
    id: 'ai.semantic-structure', category: 'ai_readiness', title: 'Content has clear semantic structure', weight: 5, modes: AI, scope: 'page', severity: 'medium',
    summary: 'Pages combine a <main> landmark, an H1, section headings and lists/tables where appropriate.',
    why: 'Clear structure helps machines split a page into meaningful passages for retrieval and citation.',
    fix: 'Use semantic HTML: <main>, headings that outline the content, lists and tables for list/table data.',
    verify: 'Inspect the outline and re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'ai.heading-clarity', category: 'ai_readiness', title: 'Headings are descriptive', weight: 4, modes: AI, scope: 'page', severity: 'low',
    summary: 'Headings are specific rather than generic ("Welcome", "Home", "More").',
    why: 'Descriptive headings tell retrieval systems what each section is about.',
    fix: 'Rewrite generic headings so they state the topic or question each section answers.',
    verify: 'Read the headings outline alone; each should make sense without the body text. Re-run the scan.',
    confidence: 'heuristic', limitation: 'Uses a small list of generic heading words; cannot judge meaning.',
  },
  {
    id: 'ai.structured-data', category: 'ai_readiness', title: 'Entity structured data is available', weight: 7, modes: AI, scope: 'page', severity: 'medium',
    summary: 'Pages expose JSON-LD / microdata types that describe what the page is about.',
    why: 'Explicit entity data lets machines identify the organisation, product or article without guessing.',
    fix: 'Add schema.org JSON-LD describing the organisation and page type.',
    verify: 'Validate with the Schema.org validator and re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'ai.entity-clarity', category: 'ai_readiness', title: 'The organisation or brand is clearly identified', weight: 6, modes: AI, scope: 'site', severity: 'medium',
    summary: 'An Organization / LocalBusiness / Person entity with a name and URL exists, and the name matches the site title or Open Graph site name.',
    why: 'A clear, consistent entity helps AI systems attribute content to the right brand.',
    fix: 'Publish Organization JSON-LD (name, url, logo, sameAs) on the homepage and keep the name consistent with the site title.',
    verify: 'Validate the JSON-LD and re-run the scan.',
    confidence: 'confirmed', limitation: 'Name matching is a text comparison and cannot judge whether the brand is well known.',
  },
  {
    id: 'ai.business-consistency', category: 'ai_readiness', title: 'Business details are consistent', weight: 4, modes: AI, scope: 'site', severity: 'medium',
    summary: 'Name, phone number and address are identical across pages and match visible tel: links where present.',
    why: 'Inconsistent business details reduce confidence in the data AI systems extract.',
    fix: 'Use one source of truth for business details and render identical values in JSON-LD and visible contact information.',
    verify: 'Compare the values in the listed pages and re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'ai.canonical-consistency', category: 'ai_readiness', title: 'Canonical, Open Graph and page URLs agree', weight: 4, modes: AI, scope: 'page', severity: 'medium',
    summary: 'The canonical URL matches the page URL, and og:url (when present) agrees with the canonical.',
    why: 'Conflicting URL signals make it unclear which version of a page should be cited.',
    fix: 'Make canonical, og:url and sitemap URLs identical for each page.',
    verify: 'View source and compare the URLs; re-run the scan.',
    confidence: 'confirmed',
  },
  {
    id: 'ai.llms-txt', category: 'ai_readiness', title: 'Optional /llms.txt file', weight: 1, modes: AI, scope: 'site', severity: 'info',
    summary: 'A plain-text /llms.txt summarising the site for language models exists.',
    why: 'llms.txt is an emerging, optional convention. No major AI product has committed to using it, so its absence is not a problem.',
    fix: 'Optional: publish /llms.txt with a short description and links to key pages in Markdown.',
    verify: 'Fetch /llms.txt and confirm it is plain text; re-run the scan.',
    confidence: 'confirmed', limitation: 'Whether any AI product reads llms.txt is not confirmed; this check is weighted minimally on purpose.',
  },
];

const BY_ID = new Map(CHECKS.map((c) => [c.id, c]));

export function getCheck(id: string): CheckDefinition | undefined {
  return BY_ID.get(id);
}

export function checksForMode(mode: ScanMode): CheckDefinition[] {
  return CHECKS.filter((c) => c.modes.includes(mode));
}

export function categoriesForMode(mode: ScanMode): Category[] {
  const present = new Set(checksForMode(mode).map((c) => c.category));
  return CATEGORY_ORDER.filter((c) => present.has(c));
}
