# Deploying FRISQ to Vercel and Supabase

FRISQ serves the React app from Vercel's static hosting, runs `/api/*` as one Vercel Function (`api/index.ts`, reached through the `/api/:path*` rewrite in `vercel.json`, which
calls the same `worker/index.ts` handler as before), and stores data in the Supabase PostgreSQL database.
The local Python security bridge is never deployed (see `.vercelignore`).

Nothing here deploys automatically. Each step below is run by the site owner, because it uses your accounts.

## 1. Database (Supabase)

1. Link the project and apply the migration in `supabase/migrations/` (this creates `scans`, `scan_events` and `usage_counters`,
   with Row Level Security enabled and anon/authenticated access revoked). It does not touch `maintenance_health`.
   ```powershell
   npx supabase link --project-ref hlcoyrxckzoqyxcyqiug
   npx supabase db push
   ```
2. Copy the connection string (Supabase > Connect > Transaction pooler) into `DATABASE_URL`. Keep it server-side only.

## 2. Project (Vercel)

1. Import the GitHub repository in Vercel. Framework: Vite. Build command: `npm run build`. Output: `dist`.
2. Add these environment variables in Vercel (Production and Preview), never with the `VITE_` prefix:
   - `DATABASE_URL`: the Supabase connection string (privileged).
   - `IP_HASH_SALT`: a long random secret.
   - Optional quota settings listed in `.env.example`.
   - Never set `DEV_ALLOW_ORIGINS` or `FRISQ_DEV_DB` in production.
3. Deploy: `npx vercel deploy --prod`, or push to the connected branch.

## 3. After deploying

* `GET https://<your-site>/api/health` returns `{"ok":true,"db":"ok",...}`.
* Run a Quick Scan against a public site you own; the terminal streams events and a report appears.
* Check the response headers (CSP, `X-Frame-Options`, HSTS) on `/` and on `/api/health`. They come from `vercel.json`.

## Local development

```powershell
npm ci
copy .env.example .env.local     # then fill in DATABASE_URL, or set FRISQ_DEV_DB=pglite for an in-memory database
npm run dev
```

`npm run dev` serves the app and `/api/*` through `scripts/dev-api.ts`. Tests use an in-memory PostgreSQL (PGlite) with the same migration.
