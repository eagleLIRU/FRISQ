# FRISQ development handover — 28 November 2026

## Confirmed from this uploaded source

- Existing React/TypeScript/Vite and Cloudflare Worker/D1 implementation remains intact. No production database change was applied.
- Pre-modification Python regression: 105 passed in this environment.
- New diagnostics: `python security/frisq_central.py readiness <project>` against a locally configured `FRISQ_HOME/Projects/<project>.json`. Reports unavailable or unconfigured scanners before an audit, including Trivy freshness without inventing a policy.
- Post-modification Python regression: 108 passed. Bundled original scanner: 17 passed.
- No blanket exclusions, scoring/release-policy changes, secret uploads, AI dependencies, or live scanner/network testing added.

## Outstanding work that has not been verified

- Gitleaks, Semgrep, Trivy, and ZAP binaries are not available in this environment. Their actual execution, vulnerability/license coverage, and version compatibility remain unverified.
- Playwright Python/browser provisioning and authorised running targets remain unavailable here; browser/endpoint checks were not executed for this update.
- Java is installed here; ZAP is not. ZAP passive/active workflows remain unverified.
- Frontend dependency installation did not complete in this environment. Do not claim TypeScript, lint, Vitest, frontend build or browser E2E pass.
- Cloudflare D1 -> Supabase Postgres migration is **not implemented**. Existing D1 structures include scans, events, usage counters and step attempts, as well as D1-specific queries, transactions and Cloudflare bindings. A verified Supabase project, environment credentials, approved hosting architecture, and migration plan are prerequisites. Do not move local security evidence or secrets to hosted storage.
- Scanner-specific database access/configurations for project Supabase/Postgres/SQLite/D1 were not implemented. Require owner-approved read-only credentials and database-specific verification policies before integrating.
- Intermittent 503/FAILED regression root cause remains unproven. Do not ascribe the issue to Windows file locking without reproducible evidence.
- Low-storage physical volume, concurrency-stress tests and full Windows-native update execution need testing on the user's PC.

## Safe installation

Use `Install-Or-Update.ps1` with a ZIP file and an explicit target folder. It stages and runs both Python suites before replacement, retains a timestamped backup, copies existing runtime directories into the update, tests again, and attempts rollback on errors. It does not install external scanners or change production deployments.

Review paths and close running FRISQ services before replacement. Keep the backup until browser/UI, D1, external scanner and project audits have been verified on Windows. Do not share runtime data folders in source releases.
