# FRISQ — Scan. Detect. Fix.

A website auditing, technical-SEO and AI-readiness platform that runs entirely on Cloudflare's **free** tier
(Workers + Static Assets + D1). It performs **real HTTP crawls**, scores what it finds with a transparent, versioned
method, streams genuine scan events to a developer-style terminal, and turns confirmed findings into repair prompts for
ChatGPT, Claude, Cursor or Codex, generated locally with no AI API.

The interface is a complete Windows 95 desktop (windows, bevels, pixel icons, MS-DOS-style terminal, typewriter
headings, Blog). See [docs/DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md).

```
Browser (React SPA, static assets) ── /api/* ──▶ Worker ──▶ D1
                                                   │
                                                   └─ engine.runStep(checkpoint) ─▶ safeFetch ─▶ target website
```

## Features

| | |
|---|---|
| Three scan modes | **Quick** (16 checks, 1 page), **Deep** (44 checks, ≤ 25 pages, link verification), **AI Visibility** (35 checks, ≤ 8 pages, AI crawlers, llms.txt) |
| Genuine crawler | Manual-redirect `fetch`, robots.txt (RFC 9309 matching, wildcard / `$`), sitemap + index, single-pass HTML extraction, link verification |
| Live terminal | Structured events from the real engine (timestamps, stage, status, evidence), follow / pause, cancel, reconnect |
| Evidence-based scoring | 56 checks, weights, severities, `not_tested` ≠ passed, coverage rule, critical ceiling — see [docs/SCORING.md](docs/SCORING.md) |
| AI Fix Studio | Select issues → pick assistant → editable A·R·T prompt with real evidence, mandatory safeguards, untrusted-content fencing; copy / download `.md` |
| History & verification | Per-workspace history in D1, re-scan to verify, resolved / new / unchanged comparison |
| Zero cost | No paid APIs, no browser rendering, quotas + per-scan limits keep it inside free quotas |

## Quick start

Requires Node 20+ (developed on 24) and npm.

```bash
npm install
cp .dev.vars.example .dev.vars        # optional: local-only settings
npm run db:migrate:local               # create the local D1 tables (once)
npm run dev                            # http://localhost:5173
```

To scan a site on your own machine, allow its exact origin in `.dev.vars` (development only; never set in production):

```
DEV_ALLOW_ORIGINS=http://127.0.0.1:3000
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server with the Worker running in workerd and a local D1 |
| `npm run build` / `npm run preview` | Production build / serve it locally |
| `npm run typecheck` · `npm run lint` | TypeScript (app, worker, tests) · ESLint |
| `npm test` | Unit + security tests (Vitest, no network) |
| `npm run test:integration` | Real HTTP against fixture sites, Worker + real local D1, CPU-per-step benchmark |
| `npm run test:e2e` | Playwright against the production build (system Edge/Chrome; no browser download) |
| `npm run test:all` | Everything above plus a production build |

## Project layout

```
shared/    types, check registry, scoring, prompts, comparison (used by Worker and UI)
worker/    API router, D1 access, quotas, scan service
worker/security/   URL validation, IP classification, DNS-over-HTTPS, safeFetch
worker/engine/     robots, sitemap, HTML extraction, checks, resumable step machine
src/       React app (dashboard, terminal, results, Fix Studio, history, settings)
tests/     unit · security · integration · e2e · fixtures (controlled test websites)
migrations/  D1 schema        docs/  scoring, deployment, limits, design/plan
```

## How a scan runs on the free plan

Workers Free allows 10 ms CPU, 50 subrequests and 50 D1 queries per invocation. A scan is therefore a **resumable state
machine**: the browser calls `POST /api/scans/:id/advance`, each call takes a short lease, performs one bounded task
(a few real requests, or a chunk of check evaluation), appends events, saves a compact checkpoint in D1, and returns. Closing
the tab pauses the scan; reopening it resumes. Measured engine cost per step is 1–4 ms in Node (see
[docs/LIMITS.md](docs/LIMITS.md)).

## Security model (summary)

SSRF protection (scheme/port/credential rules, private/loopback/link-local/metadata blocking for IPv4/IPv6 including mapped and
NAT64 forms, DNS-over-HTTPS answer validation, manual redirect re-validation, response caps, timeouts), untrusted-content
isolation (React text nodes only; prompts fence evidence), per-workspace privacy (hashed key), quotas and cooldowns.
Known residual risk: Workers `fetch()` cannot pin a connection to a vetted IP, so a DNS-rebinding window exists between the DoH
check and the platform's own resolution. Details: [docs/LIMITS.md](docs/LIMITS.md).

## Deployment

See [docs/DEPLOY.md](docs/DEPLOY.md). Deployment is **not** performed by any script here; it needs your Cloudflare login.

## Status

Phase 1. See [docs/LIMITS.md](docs/LIMITS.md) for what is and is not verified.
