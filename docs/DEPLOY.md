# Deploying FRISQ to Cloudflare (free plan)

> Nothing in this repository deploys automatically, and **live deployment has not been verified** by the author of this phase:
> it needs your Cloudflare account. Everything below uses the Workers Free plan; no paid product is required or enabled.

## One-time setup

1. Install and log in (opens a browser; you authorise Wrangler):
   ```bash
   npm ci
   npx wrangler login
   ```
2. Create the database and copy the printed `database_id` into `wrangler.jsonc` (replace the all-zeros placeholder):
   ```bash
   npx wrangler d1 create webdoc
   ```
3. Apply the schema to the remote database:
   ```bash
   npm run db:migrate:remote
   ```
4. (Optional) tune free-tier quotas in `wrangler.jsonc` → `vars`: `DAILY_SCAN_LIMIT_GLOBAL`, `DAILY_SCAN_LIMIT_OWNER`,
   `DAILY_SCAN_LIMIT_IP`, `MAX_CONCURRENT_PER_OWNER`, `SAME_HOST_COOLDOWN_SECONDS`.
   **Never set `DEV_ALLOW_ORIGINS` in production**: it disables private-network protection for the listed origins.

## Deploy

```bash
npm run build
npx wrangler deploy --dry-run     # validates the bundle and config without publishing
npm run deploy                    # builds and publishes (requires wrangler login)
```

The Worker serves `/api/*` (it is the only path that invokes the Worker; static assets are free and unlimited), the SPA is
served from static assets with SPA fallback.

## After deploying

* `GET https://<your-worker>/api/health` → `{"ok":true,"db":"ok",…}`
* Open the site, run a Quick Scan against a public site you own, and confirm the terminal streams events and a report appears.
* Static-asset response headers (CSP, `X-Frame-Options`, …) come from `public/_headers`.

## Keeping inside the free plan

| Resource | Free allowance (checked 2026-10-12, developers.cloudflare.com) | How FRISQ stays inside it |
|---|---|---|
| Worker requests | 100,000 / day | Static assets are free; only `/api/*` runs the Worker; ≈ 25–40 API calls per scan |
| CPU per invocation | 10 ms | One bounded task per call; chunked check evaluation; measured 1–4 ms/step in Node |
| Subrequests per invocation | 50 external, 1,000 binding calls; D1: 50 queries | ≤ 30 external requests per step; events inserted in multi-row statements |
| D1 rows written | 100,000 / day | Global daily scan cap (default 120), ≤ 250 events per scan, one checkpoint row update per step |
| D1 rows read | 5,000,000 / day | Indexed lookups only |
| D1 storage | 5 GB (500 MB / DB) | 30-day retention, ≤ 40 scans per workspace, checkpoint deleted when a scan finishes |

When a free limit is hit, Cloudflare returns errors rather than charging; FRISQ reports `storage_unavailable` (HTTP 503)
and the daily-limit messages, and does not retry in a loop. Browser Rendering and other paid products are not used.

## Operating notes

* **History model:** browser-held workspace key (hashed on the server). There is no account system and no cross-device sync
  unless the user copies their key (Settings).
* **Quotas reset** at 00:00 UTC.
* **Rolling back:** `npx wrangler rollback`. **Schema changes:** add a new numbered file in `migrations/` and run
  `npm run db:migrate:remote`.
