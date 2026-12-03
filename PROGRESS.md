# WebDoc Phase 1 — Progress / handoff

Plan: docs/superpowers/plans/2026-10-12-webdoc-phase1.md · Spec: docs/superpowers/specs/2026-10-12-webdoc-phase1-design.md

Status: **PARTIALLY VERIFIED** — nothing has been deployed. Last updated 2026-10-12 (end of session 1).

## Last verified green (this session, after the code-review fixes)
- `npx tsc -p tsconfig.worker.json` / `tsconfig.node.json` — clean
- `npx eslint .` — clean
- Unit: 289 passed (12 files)
- Integration: 64 passed, 4 skipped (opt-in live-internet tests)
- Local D1 has migrations 0001 + 0002 applied

## NOT re-run since the review fixes (do these first next session)
0. DONE after the review fixes: full `npm run test:all` exited 0 — typecheck, lint, 289 unit, 64 integration, build, and all 23 Playwright E2E tests (incl. axe a11y/CSP/XSS).
1. Try it locally: double-click `1-INSTALL.bat` once, then `2-START.bat` (opens http://localhost:5173/).
4. `npx wrangler deploy --dry-run` (after build)
5. Vercel at butlerandai.site/webdoc: NOT possible as-is (API is Cloudflare Workers + D1; the app assumes the site root). Needs backend on Cloudflare, `/webdoc` base path in the app, and a rewrite on the butlerandai Vercel project.
5. `WEBDOC_LIVE=1 npx vitest run --project integration tests/integration/live.test.ts` (optional, real DNS-over-HTTPS)
6. Re-run `tests/integration/cpu.test.ts` numbers and update docs/LIMITS.md
7. Docs still to update: docs/LIMITS.md, README.md, docs/DEPLOY.md — 64 KB analysis cap (16 KB in retry "light" mode), optional `IP_HASH_SALT` secret, step-attempt degradation (levels 1–3), migration 0002, lease 45 s, same-site-only sitemaps
8. Call `ReportFindings` for the code-review findings (quota TOCTOU, robots ReDoS, lease/step wall time, parser CPU, off-host sitemap fetches, unbounded body read, robots group count, unsalted IP hash) with outcomes `fixed`, then run `/verification-before-completion` and give the final short report.

## Review fixes landed this session
- Atomic quota reservation (`reserveQuota`/`releaseQuota`), version-checked `releaseLease`, `attempts` column (migration 0002)
- Degraded mode: `runStep(cp, deps, { attempts })` — 1 = light parse cap + smaller analyse chunk, 2 = skip the page/task/links batch that keeps failing (`step_incomplete`), 3 = wind crawl down, or fail without a report if scoring itself cannot finish
- Step deadline (`STEP_LIMITS.maxStepWallMs` 20 s) in `pool()`; unstarted pages re-queued; link probes 5 s timeout
- Sitemaps/children fetched only if same-site; robots `groupCount` is the real group count
- Custom linear HTML tokenizer + indexOf sitemap parser (htmlparser2 removed); linear robots matcher (ReDoS-safe); bounded streaming `readJson`

## Not verified / known limits
- Live Workers-runtime CPU time (measured only in Node: max ≈ 3.6 ms/step) — **live deployment unverified**
- DNS-rebinding residual risk (documented in docs/LIMITS.md)
- Not deployed: needs explicit approval + `wrangler d1 create` + real `database_id` in wrangler.jsonc

Facts: Node 24.16, npm 11; TS pinned ~6.0 (typescript-eslint < 6.1); system Edge for Playwright (no browser download).
Lesson: write regex-heavy edits with Write/Edit/patch scripts, never shell-escaped sed.
