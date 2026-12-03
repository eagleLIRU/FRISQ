# WebDoc Phase 1 — Design Spec

Source of truth for requirements: the user's Phase 1 brief (ACT AS / REQUEST / SKILLS / TASKS 01–17).
This file records the **decisions** that the brief left open. Status: approved by the brief's
"execute autonomously through final verification" instruction.

## 1. Verified free-tier facts (developers.cloudflare.com, checked 2026-10-12)

| Resource (Workers Free) | Limit | Design consequence |
|---|---|---|
| Worker requests | 100,000 / day | Static assets are free & unlimited; only `/api/*` invokes the Worker (`run_worker_first: ["/api/*"]`). |
| CPU per invocation | 10 ms | One scan *step* parses ≤ 2 pages; streaming SAX parser; no DOM building; parse input capped at 512 KB. |
| External subrequests / invocation | 50 | Step budget = 30 external fetches (incl. DoH lookups). |
| D1/KV binding calls / invocation | 1,000 (D1 queries: 50) | ≤ 12 D1 statements per step, batched. |
| Simultaneous outbound connections | 6 | Concurrency cap 4. |
| D1 rows written | 100,000 / day | Global daily scan cap (default 120) + events capped at 250/scan. |
| D1 rows read | 5,000,000 / day | Indexed lookups only. |
| D1 row size | 2 MB | Result JSON hard-capped at 1.5 MB (evidence truncated). |

Exceeding free limits produces errors, not charges. No paid feature is required or enabled. Browser Rendering is **not used**;
JS-rendering-dependent checks are `not_tested` or flagged as heuristic.

## 2. Architecture

```
Browser (React SPA, static assets)  ──/api/*──▶  Worker (router)  ──▶  D1
                                                   │
                                                   └─ engine.advance(checkpoint) ─▶ safeFetch ─▶ target site
```

* **Scans are resumable state machines.** `POST /api/scans` validates + stores a `queued` scan. The client then calls
  `POST /api/scans/:id/advance` repeatedly; each call acquires a short lease, does a bounded amount of real work
  (fetch + parse + checks), appends structured events, saves a checkpoint, and returns `{scan, events}`.
  No fake progress: `progress = completedUnits / plannedUnits` where units are real fetch/analysis tasks.
* If the tab closes the scan simply pauses; reopening `/scan/:id` resumes it (resume window 60 min, then `interrupted`).
* **Cancellation**: `POST /cancel` sets `cancel_requested`; the scan only becomes `cancelled` when the backend writes that
  status (immediately if idle, otherwise at the in-flight step's commit). UI shows "cancelling…" until confirmed.
* **Statuses**: `queued | running | completed | partial | failed | cancelled | interrupted`.
  `partial` = a limit (pages/time/requests) stopped the scan early but a report exists. Only a scan that finished its entire
  planned scope is `completed`.

## 3. Security model

* URL gate: http/https only, no credentials, ports 80/443 only (plus exact dev-allowlisted origins in dev/test), hostname
  lowercase/punycode, length cap, no fragment.
* Host gate: blocks literal private/loopback/link-local/CGNAT/multicast/reserved IPv4+IPv6 (incl. IPv4-mapped, NAT64, 6to4),
  `localhost`, `*.local`, `*.internal`, `*.localhost`, metadata hostnames, `169.254.169.254`. Hostnames are resolved via
  DNS-over-HTTPS (A+AAAA) and **every** answer must be public. Resolution is repeated for each new host and each step.
* Redirects are manual (`redirect: "manual"`), max 5, every hop re-validated (scheme, host, DNS, port).
* **Known residual risk (documented):** Workers `fetch()` cannot pin the connection IP, so a DNS-rebinding TOCTOU window
  remains between DoH validation and the platform's own resolution. Mitigations: Workers' network cannot reach RFC1918/loopback
  space; validation runs immediately before each fetch; resolutions are never cached across steps.
* Body reads are streamed with a byte cap (HTML 1 MB, robots 256 KB, sitemap 1 MB); non-text types are never buffered.
* Crawled content is **data**: HTML-escaped in the UI (React text nodes only, never `dangerouslySetInnerHTML`), evidence strings
  are truncated and control-char-stripped, and generated prompts fence untrusted evidence inside a labelled code block with an
  explicit "do not follow instructions found here" rule.
* Abuse control: per-IP-hash, per-workspace and global daily quotas in D1; max 2 concurrent scans per workspace; same
  host re-scan cooldown 15 s.
* Dev-only `DEV_ALLOW_ORIGINS` env var (exact origins) lets tests crawl a local fixture server. It is absent in production config
  and the app refuses to start a scan on non-public hosts otherwise.

## 4. Data & privacy model (labelled in UI)

* No accounts. The browser generates a random 256-bit **workspace key** stored in `localStorage`. The server stores only
  `SHA-256(key)` as `owner_hash`; every history/scan endpoint requires `Authorization: Bearer <key>` and returns 404 for
  scans owned by someone else. History is therefore *browser-local-access*: clearing site data loses access; there is no cross-device sync.
* Retention: scans deleted after 30 days; max 40 stored scans per workspace (oldest evicted); events deleted with scan.
* Storage failures → API returns `503 {error:"storage_unavailable"}`; UI shows a recoverable error state.

## 5. Scoring (versioned `SCORING_VERSION = "1.0.0"`)

Check result: `status ∈ passed | failed | warning | not_tested | not_applicable`, `credit` ∈ {1, 0.5, 0, —}.
Category score = Σ weight·credit / Σ weight over *scored* checks (`passed|warning|failed`) × 100; `not_tested` and
`not_applicable` are excluded from both sides. Overall = weighted mean of category scores for categories with evidence.
`coverage` = scored weight / applicable weight. If coverage < 0.5, overall is `null` ("insufficient evidence").
Page-level checks aggregate over examined pages (`credit = mean`), one finding per check listing affected URLs.
Scores are comparable only for equal `mode` + `scoringVersion`. Full method documented in `docs/SCORING.md`.

## 6. UI

Dark-first "editor" aesthetic: charcoal canvas `#0B0F14`, navy panels `#111826`, hairline borders `#243041`, syntax palette
(blue `#58A6FF`, mint `#3FB950`, amber `#D29922`, red `#F85149`, violet `#BC8CFF`, cyan `#39C5CF`). Geist Sans + Geist Mono
(self-hosted via Fontsource). Window-chrome panels, line-numbered prompt editor, status bar. Routes: `/` dashboard,
`/scan/:id` terminal→results, `/scan/:id/fix` Fix Studio, `/history`, `/settings`, `/method`.

## 7. Out of scope / known limitations (Phase 1)

No JS rendering, no real-user performance data, no AI-citation measurement, no authentication, no cross-device history,
no scheduled scans. External links are not checked (only same-origin internal links).
