# FRISQ scoring methodology (version 1.0.0)

Every score FRISQ shows is computed from real checks against real HTTP responses. The same evidence always yields the same
score. The rules live in `shared/checks.ts` (definitions, weights, severities) and `shared/scoring.ts` (the maths), are
versioned by `SCORING_VERSION` in `shared/constants.ts`, and are explained in the app at **Scoring**.

## Check results

| Status | Credit | Meaning |
|---|---|---|
| `passed` | 1.0 | The check ran and the site meets it. |
| `warning` | 0.5 | The check ran and found a minor or partial problem. |
| `failed` | 0 | The check ran and the site does not meet it. |
| `not_tested` | excluded | The check could not be performed (page unreachable, data needs JavaScript rendering, request budget reached, scan cancelled). **Never counted as passed.** |
| `not_applicable` | excluded | The check does not apply (for example no forms to label). |

Page-level checks are evaluated on every examined page and aggregated: `credit = mean(per-page credit)`; the status is
`failed` if any page failed, else `warning` if any warned, else `passed`. A finding lists the affected URLs (first 10 plus
the total). If only a small share (<20%, at least 5 pages) of pages fail and the start page is not among them, the severity
is lowered one level.

Each result carries: id, category, weight (from the definition), status, credit, effective severity, a plain-language
explanation, bounded technical evidence, affected URLs, the number of pages the verdict is based on, and (for untested
checks) the reason.

## Formula

```
category score = round( 100 × Σ(weight × credit) / Σ(weight) )         over scored checks (passed / warning / failed, weight > 0)
overall        = round( Σ(categoryWeight[mode] × categoryScore) / Σ(categoryWeight[mode]) )   over categories that have evidence
coverage       = Σ(weight of scored checks) / Σ(weight of applicable checks)
```

* `weight: 0` checks (technology indicators, AI training-crawler policy) are shown but never scored.
* If `coverage < 0.5` the overall score is **withheld** (`null`, "insufficient evidence") rather than guessed.
* **Critical-failure ceiling:** if a check whose failure severity is *critical* has status `failed`
  (site unreachable, robots.txt blocks all crawlers, plain HTTP, noindex on the start page), the overall score is capped at
  **69**. The report states the cap and the uncapped value.
* Colour bands in the UI: ≥ 85 good, 60 to 84 needs work, < 60 poor.

## Category weights by scan mode

| Category | Quick | Deep | AI Visibility |
|---|---:|---:|---:|
| Crawlability | 22 | 20 | 12 |
| Indexability | 24 | 18 | 12 |
| Structured data | 10 | 10 | 15 |
| Content organisation | 14 | 12 | 10 |
| Technical accessibility | – | 18 | 3 |
| Technical quality | 30 | 22 | 6 |
| AI crawler readiness | – | – | 42 |

Categories with no checks in a mode are not shown for that mode.

## Severity

Each check has a base severity used when it **fails**; a **warning** is one level lower (never below *low*; *info* stays
*info*). Levels: critical, high, medium, low, informational. Findings are sorted by severity, then weight.

## Modes

* **Quick Scan** (16 checks): start page + robots.txt + sitemap + HTTP→HTTPS probe.
* **Deep Scan** (44 checks): Quick checks plus crawl of up to 25 pages (depth 3), link verification, duplicates, accessibility
  signals, security headers, soft-404 probe, canonical/sitemap target verification, technology indicators.
* **AI Visibility Scan** (33 checks): up to 8 pages (depth 2), AI-crawler robots.txt policy, page-level restrictions, server-delivered
  content, semantic structure, structured data/entity clarity, business-detail consistency, optional `llms.txt`.

Scores are comparable only between scans of the **same website, mode and scoring version** (`shared/compare.ts` enforces this).

## Accuracy statements

* AI-readiness is a technical assessment. It does **not** measure or predict citations or recommendations in ChatGPT,
  Claude, Gemini, Perplexity or any other product.
* `llms.txt` is optional and unconfirmed as a ranking/citation input; its check has weight 1 and info severity.
* AI training-crawler directives (GPTBot, ClaudeBot, CCBot, Google-Extended, …) are reported but not scored: blocking them
  is a policy choice. Blocking search/assistant crawlers (OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User,
  PerplexityBot, …) **is** scored. The crawler-token list is a point-in-time snapshot (`shared/ai-bots.ts`).
* FRISQ fetches HTML only and does not execute JavaScript. Heuristic checks are labelled `heuristic` in the report.
* Reports state how many pages were examined and never claim whole-site coverage that was not crawled.

## Changing the rules

Any change that can alter a score for the same evidence (weights, thresholds, check logic, category weights, the ceiling)
requires bumping `SCORING_VERSION`. Old reports keep the version they were produced with.
