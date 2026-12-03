# WebDoc Phase 1 Implementation Plan

> **For agentic workers:** Execute with superpowers:executing-plans, test-first (superpowers:test-driven-development). Checkbox = tracked progress.

**Goal:** Zero-cost website auditing platform (3 scan modes, live terminal, evidence-based scoring, AI Fix Studio, history/verification) on Cloudflare Workers + D1.

**Architecture:** React SPA (static assets) + one Worker. Scans are checkpointed, resumable state machines advanced by bounded `advance` calls (fits Workers Free: 10 ms CPU / 50 subrequests). Engine is runtime-agnostic and takes injected `fetch`/DNS/clock so it is unit-testable and also integration-tested against real HTTP fixtures.

**Tech Stack:** Vite 8 + `@cloudflare/vite-plugin`, React 19, TypeScript 6, Tailwind 4, react-router, Zod, htmlparser2 (SAX), Lucide, Vitest, Playwright (system Edge/Chrome), Wrangler/D1.

**Spec:** `docs/superpowers/specs/2026-10-12-webdoc-phase1-design.md`

## Global Constraints
- No paid API/service; no browser rendering requirement; stay within Workers Free + D1 Free (see spec §1).
- No fabricated data: every score/finding derives from fetched responses. Untested ⇒ `not_tested`, never `passed`.
- Crawled content is untrusted: never rendered as HTML, never treated as instructions.
- Never deploy; no secrets in repo.

## File Structure
```
shared/   constants.ts types.ts schemas.ts checks.ts scoring.ts prompts.ts compare.ts text.ts
worker/   index.ts  http.ts  db.ts  quota.ts  scans.ts
worker/security/  ip.ts  url.ts  dns.ts  safe-fetch.ts
worker/engine/    robots.ts sitemap.ts html.ts site.ts page-checks.ts site-checks.ts ai-checks.ts engine.ts events.ts
src/      main.tsx App.tsx index.css  lib/{api,workspace,format,useScan}.ts  components/*  routes/*
tests/    unit/*.test.ts  security/*.test.ts  integration/*.test.ts  e2e/*.spec.ts  fixtures/site-server.ts
migrations/0001_init.sql   docs/{SCORING,DEPLOY,LIMITS}.md   PROGRESS.md
```

## Tasks
- [ ] **T1 Scaffold** — package.json, tsconfigs, vite/wrangler/vitest/playwright/eslint config, D1 migration. *Done when:* `npm run typecheck`, `lint`, empty `test`, `build` pass.
- [ ] **T2 Security core (TDD)** — `ip.ts`, `url.ts`, `dns.ts`, `safe-fetch.ts`. Produces `validateTargetUrl(raw, opts)`, `isPublicIp(ip)`, `assertPublicHost(host, resolver)`, `safeFetch(url, opts, deps)` returning `{status, headers, body, truncated, finalUrl, redirects[]}`. Security tests: private/loopback/link-local/metadata/IPv6/mapped/obfuscated IPs, schemes, creds, ports, redirect revalidation, oversize body, timeout.
- [ ] **T3 Parsers (TDD)** — `robots.ts` (groups, wildcard/`$`, longest match, crawl-delay, sitemaps, AI-bot directives), `sitemap.ts` (urlset/index, caps), `html.ts` (single-pass SAX → `PageFacts`).
- [ ] **T4 Checks + scoring (TDD)** — `shared/checks.ts` registry (id/category/weight/modes/severity/explain/fix/verify), page/site/AI check functions, `shared/scoring.ts`, severity classification.
- [ ] **T5 Engine (TDD)** — `engine.ts` state machine (`createScan`, `advance`, `finalize`), events, limits (pages/depth/requests/duration), partial/cancel handling. Integration-tested vs fixture site.
- [ ] **T6 Worker API + D1** — routes, auth by workspace key, quotas, leases, retention, history, compare, cancel, error handling. Integration tests through real Worker (workerd) + real HTTP fixture.
- [ ] **T7 Prompt generator + compare (TDD)** — `shared/prompts.ts` (ChatGPT/Claude/Cursor/Codex, ART structure, safeguards, untrusted-evidence fencing), `shared/compare.ts`.
- [ ] **T8 Frontend foundation** — design tokens, app shell, nav, status bar, api client, workspace key, `useScan` runner (advance loop, retry/backoff, cancel).
- [ ] **T9 Dashboard + Terminal** — URL input/validation, scan cards, recent scans, live terminal (colour logs, expandable evidence, auto-scroll + pause, cancel, completion/error states).
- [ ] **T10 Results workspace** — summary, category scores, findings (search/filter/sort/expand/select), verification + comparison.
- [ ] **T11 Fix Studio** — selection, assistant picker, generated prompt, editor (line numbers, edits preserved, reset/regenerate), copy, download .md.
- [ ] **T12 History, Settings, Method pages**.
- [ ] **T13 Playwright E2E** — all three modes, cancel, fix studio, history/compare; visual QA at desktop/mobile via browser; fix defects.
- [ ] **T14 Docs & hardening** — README, SCORING.md, DEPLOY.md, LIMITS.md, `.dev.vars.example`; review pass (`/review`-style), verification-before-completion.

## Verification gate (must all be run, not assumed)
`npm run typecheck && npm run lint && npm test && npm run test:integration && npm run build && npm run test:e2e`
