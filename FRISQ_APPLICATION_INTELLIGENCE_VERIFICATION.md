# FRISQ Application Intelligence — implementation and verification

Date: 28 November 2026

## What is implemented in this update

- Existing FRISQ Python security scanning, local workspace, React interface, saved project configuration and ART Fix Studio retained.
- New `security/local/intelligence.py` with bounded source route and link discovery; read-only DOM inspection for explicitly isolated and egress-restricted browser targets; observed headings, links, form metadata and buttons; bounded same-origin, GET/HEAD/OPTIONS-only routing; WebSocket blocking; feature classification; five understanding-level records; and an evidence-labelled local knowledge model.
- Six optional project-understanding answers in the existing Windows 95 styled React local workspace; backend validation, secret-pattern rejection and saving through existing project configurations.
- Exact deterministic owner text expectations in the format `On /path show "text"` or `On /path hide "text"` (one per line), subject to a restricted path grammar. Ambiguous free text is saved as context, not converted into assertions.
- Source-only test-plan preview in the local UI. Read-only browser discovery is attempted only during authorised audits on declared isolated local/staging targets with egress restriction.
- Application intelligence in the existing worker/report, dedicated browser-test results in the report, and comparison of discovered routes against locally stored prior snapshots inside each browser workspace.
- Locked audit objective recorded in knowledge. No change of objective is inferred from observations.
- Windows update wrapper with target validation, backup, runtime-data preservation, Python and frontend verification gates, rollback and launch of `C:\Security\FRISQ-Final`.
- Controlled positive and negative HTML fixtures and optional real Chromium fixture test.

## Actual test results here

- Original source baseline before modifications: 108 Python tests passed.
- After integration: 118 Python tests discovered; 117 passed, 1 real Chromium fixture test skipped (opt-in).
- Original FRISQ scanner tests: 17 passed.
- Python compilation: passed.
- Python worker integration fixture: produced a PARTIAL report with discovered `/profile` route and locally persisted project knowledge.
- Playwright package importable and Chromium launches via `/usr/bin/chromium`, but requests to a local test server were blocked by the sandbox (`ERR_BLOCKED_BY_ADMINISTRATOR`). Actual browser interaction and defect-detection testing could not be verified here.
- `npm ci` did not complete in the environment. Frontend unit tests, integration tests, typecheck, lint and production build could not be verified here.
- Windows PowerShell updater and rollback could not be executed from this Linux environment.

## Outstanding original requirements — NOT implemented or verified

This is a genuinely executable **partial implementation**, not the complete Application Intelligence Engine or full Playwright Test Studio specified by the owner. In particular:

- Automatic complete user journeys, authentication/onboarding, role/tenant isolation, CRUD, uploads and persistence, booking/payment safety, comprehensive business-rule oracles, advanced negative/boundary testing and full functional/security correctness verification.
- Nine independent cooperating Python subsystems/state-machine reasoning, dependency graph scheduling, comprehensive objective progress/resumption, pause/resume of individual browser tests and automatic replanning.
- Secure interactive test-account credential entry and credential isolation, step-by-step visual journey editing, comprehensive live browser progression and safe interrupt/resume.
- Full user-account controls, approval of discovered knowledge, source/requirements conflict handling, comprehensive duplicate detection, regression/reproduction with before/after evidence, automated ART generation from new functional findings, and production-grade evidence sanitisation.
- Broad framework support, complete detection accuracy, false-positive/missed-defect measurement and universal browser-level application discovery.
- Fully verified frontend integration, Windows installation and rollback.

No claim of complete application coverage, broad security verification, production readiness or 99.99% reliability is made. The new discovery layer intentionally marks unverified functionality as unverified and forces intelligence-enabled audits to PARTIAL until appropriate verification is available.

## Usage after extracting the ZIP

1. Close the existing FRISQ local window and any process using port 5173.
2. Extract the entire ZIP to a separate folder outside `C:\Security\FRISQ-Final`.
3. Double-click `APPLY-UPDATE.bat`. It launches `Update-FRISQ.ps1` and targets only `C:\Security\FRISQ-Final`.
4. The script checks the original installation, stages and verifies Python code, backs up the old installation, preserves runtime state and configuration, applies the new code and attempts npm/typecheck/lint/build verification. On failure it reports the cause and rolls back; do not treat a failed update as successful.
5. When successful it launches the updated `2-START.bat` from the correct directory. Open **Local workspace** to configure optional project understanding and discovery.

Local browser inspection requires a compatible Playwright/Chromium installation. When configured, choose **Show Playwright journey browser window** to make browser operation visible. Interactive journey writes continue to require existing isolation and explicit authorisation controls.
