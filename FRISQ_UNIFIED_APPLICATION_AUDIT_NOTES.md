# Unified Application Audit update

## Install
Close the FRISQ browser and running terminal. Extract this ZIP outside C:\Security\FRISQ-Final. Run APPLY-UPDATE.bat. The existing targeted updater checks source hashes, backs up affected files, runs required Python/frontend checks and restores affected source files if verification fails. It does not replace databases or runtime project data. The terminal remains open and logs output to FRISQ-update.log. The actual Windows installer run has not been verified here.

## Changes
- Three dashboard entry points: Website Scan, Application Audit, Saved Projects / History.
- Adaptive application target dropdown: online application, local project, local running application, and the existing GitHub/registered project options.
- Online application accepts an HTTPS origin without a local source folder. Local project accepts a folder with optional origin. Local running application accepts an origin with optional source folder. If a running app includes source, the existing folder audit contract is used with the supplied origin.
- Objective dropdown and optional plain-English instructions are stored with project understanding. The Full End-to-End Audit option records the objective; it does not create universal test coverage. Unsupported instructions are unverified. Existing source-only preview remains available and is clearly labelled as a preview.
- Six optional questions and advanced settings are collapsed. Existing test-account configuration via FRISQ_TEST_* environment variables, advanced JSON, scanner selection, authorization, saved projects and audit history remain available. No credentials are requested in free-text fields.
- Public production mode adds passive local inspection: one unauthenticated HTTPS root GET (public DNS host, port 443, public IP pinning and certificate verification; no redirects, links followed, scripts, forms, credentials, cookies or cross-origin requests). Bounded 128 KiB HTML and 12-second subprocess deadline. The HTML is parsed locally into route references, feature hints and control counts. Raw HTML is not saved. This does not spend a website scan quota. The separate existing website scan remains optional and is off by default.
- Existing production Playwright and active security restrictions remain in force. Authorized isolated local/staging mode still requires egress controls for browser discovery. Public HTML is not browser execution or verification of business functionality.
- Public inspection evidence is visible in Browser tests / Application intelligence. Incomplete work remains PARTIAL and cannot produce a passing security decision merely from discovery.

## Actual verification in this environment
- Python local regression suite: 127 tests run, 126 passed, 1 opt-in real Chromium test skipped. Includes nine new tests, including controlled/mocked public transport, DNS boundaries, authorization, separate public vs browser evidence and real local worker/report integration with a mocked public response.
- Original FRISQ scanner suite: 17 passed.
- Installer fixture suite: 5 passed, including simulated rollback and preserved private state.
- Changed TypeScript/TSX syntax: transpiler reported zero diagnostics. This is not full TypeScript type checking.
- Full frontend typecheck blocked: missing vite/client type definitions (node dependencies unavailable in this environment). Frontend unit tests, lint, build, new Playwright UI tests, real HTTPS fixture transport, real browser execution and actual Windows install remain unverified here. The Windows updater requires its configured verification steps before launch. Do not bypass a failed verification.
- No network request to PATTIO or any live user application was made during development.

## Remaining limitations
The previous partial Application Intelligence implementation remains partial. Automatic full user-journey planning, arbitrary natural-language interpretation, authenticated production testing and complete business-rule verification are not implemented. Public HTML mode inspects only the root document and cannot reveal client-rendered or authenticated pages. The selected objective is recorded; it is not a complete objective-specific planner. Test credentials still use existing local environment-variable fixtures, not a new visual credentials vault. Saved project configurations are preserved; optional website-scan selection remains an independent per-audit choice. No database migration, new paid service or dependency was introduced.
