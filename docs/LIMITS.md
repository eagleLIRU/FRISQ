# Limits, resource controls and known limitations (Phase 1)

## Free-plan facts (verified against developers.cloudflare.com on 2026-10-12)

Workers Free: 100,000 requests/day, **10 ms CPU** per invocation, **50 external subrequests**, 1,000 binding calls, 6 simultaneous
outbound connections, no wall-clock limit while the client is connected. Static asset requests are free and unlimited.
D1 Free: 5,000,000 rows read/day, 100,000 rows written/day, 5 GB total / 500 MB per database, **50 queries per invocation**,
2 MB max row size. Exceeding free limits returns errors (not charges) until the next 00:00 UTC reset. These values can change;
re-check before relying on them.

## What FRISQ enforces

| Control | Value |
|---|---|
| Daily scans | 15 per workspace, 25 per network (hashed), 120 shared (all configurable via `wrangler.jsonc` vars) |
| Concurrent scans | 2 per workspace; same-host cooldown 15 s |
| Pages / depth / requests / time | Quick 1 / 0 / 24 / 90 s · Deep 25 / 3 / 150 / 240 s · AI 8 / 2 / 60 / 150 s |
| Link verification (Deep) | ≤ 40 internal links, HEAD with GET fallback |
| Per request | 8 s timeout, 5 redirects, 1 MB HTML (512 KB parsed), 256 KB robots.txt, 1 MB sitemap |
| Per step | ≤ 30 external requests, ≤ 2 pages, ≤ 12 checks evaluated, ≤ 12 D1 statements |
| Storage | 30-day retention, ≤ 40 scans per workspace, ≤ 250 events per scan, report ≤ 1.5 MB, checkpoint removed on completion |
| Politeness | `WebDocBot` user agent; honours robots.txt for every page after the start URL; honours `Crawl-delay` up to 2 s; staggered request starts |

When a limit is reached the scan stops safely, keeps what it collected, and is labelled **partial** with the reason. Cancelled and
abandoned scans keep a labelled partial report; scans that never fetched a page have none. Nothing retries in an unbounded loop.

## Measured vs. assumed

* **Measured (Node 24, this repository's benchmark `tests/integration/cpu.test.ts`):** engine + checkpoint serialisation cost per scan
  step is **1.2–1.7 ms median and ≤ 3.6 ms worst** over Quick / Deep / AI runs against fixture sites, with network wait excluded
  (recorded responses are replayed from memory). Before chunking the check evaluation, the worst step was 13.8 ms, which is why
  evaluation is now split into 12-check steps.
* **Not verified:** CPU time on the real Workers runtime, and behaviour under real free-plan throttling. Node and workerd share V8,
  but a cold isolate, the Workers bundle's startup, D1 client overhead and `fetch` internals all add CPU that the benchmark does not
  see. If a step ever exceeds 10 ms in production, Workers returns error 1102 for that call; the lease then expires and the
  scan retries the same checkpointed step. Lower `ANALYSE_CHUNK` (`worker/engine/finalize.ts`) or `maxPagesPerStep`
  (`shared/constants.ts`) if that happens.
* **Not verified:** live deployment, production DNS-over-HTTPS resolution from Cloudflare's network, and D1 behaviour at the daily
  write limit (the code returns a clean HTTP 503; this was unit-tested with a failing database, not with a real exhausted quota).

## Security notes and residual risks

* **DNS rebinding:** Workers' `fetch()` cannot pin a connection to a pre-validated IP. FRISQ resolves every host through
  DNS-over-HTTPS (A and AAAA) immediately before connecting and refuses any host with a non-public answer, re-validates every
  redirect hop, and refuses non-80/443 ports. A hostile authoritative DNS server could in theory still answer differently to the
  platform's own resolver; Cloudflare's network additionally cannot reach RFC 1918 or loopback space. This window cannot be
  fully closed from inside a Worker.
* **Robots policy:** the start URL is always requested once (you asked for it); every other page requires robots.txt permission.
  A robots.txt that is unreachable (5xx) is reported as a failure and crawler access is reported as untested, not assumed.
* **Untrusted content:** all crawled text is rendered as React text nodes (an ESLint rule forbids `dangerouslySetInnerHTML`),
  control and bidi characters are stripped, evidence is length-bounded, and generated prompts fence it as untrusted data.
* **Workspace key:** a bearer secret held in `localStorage`. Anyone with the key can read that workspace's history. Cross-site
  requests cannot use it because it is sent in a header, not a cookie.
* **Dev allow-list:** `DEV_ALLOW_ORIGINS` exists only so tests and local development can scan localhost fixtures. It matches exact
  origins and must stay unset in production (the Settings page shows a notice when it is active).

## Known limitations

* No JavaScript rendering: single-page-app content is not seen; checks that depend on it are heuristic or not tested. No real-user
  performance data (response time is one measurement from one edge location).
* AI-readiness is technical only; it does not measure AI citations. The AI-crawler list is a snapshot (`shared/ai-bots.ts`).
* External links are not checked; sitemap and canonical targets are sampled (≤ 5 each); gzip sitemaps are not read.
* History is browser-key based: no accounts, no cross-device sync without copying the key; clearing site data loses access.
* Dark theme only. Scoring and prompts are English only.
* The page, link and request limits mean a Deep Scan describes up to 25 pages, never necessarily the whole site; reports say so.
