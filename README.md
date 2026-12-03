# FRISQ — Scan. Detect. Fix.

Integrated source build combining the recovered original website auditor and latest corrected Python security controller. The original Windows-style React interface, website checks, scan modes, website scoring, crawler, history and prompt generator are retained. The local workspace adds source security audits, scanner reports, configured browser journeys, ART prompts and verification.

**Release status: integration implemented; full release verification outstanding.** See [release status](docs/RELEASE_STATUS.md) before using this build. No account or paid AI API is required by FRISQ.

## Windows local setup

Extract into a new folder. Do not overwrite the existing C:\Security installation or original WebDoc. Use Node.js 24, Python 3.11+ and the existing security tools. Run `1-INSTALL.bat`, then `2-START.bat`. Open http://127.0.0.1:5173/ if the browser does not open automatically. `3-VERIFY.bat` runs the test suite. See [local setup and scope](docs/LOCAL.md).

## Public operation

The original Cloudflare Worker and D1 application provide the website inspection experience. The local Python bridge is not deployed with the public app. See [deployment](docs/DEPLOY.md), subject to the release blockers in [release status](docs/RELEASE_STATUS.md). No public deployment was performed.

## Source layout

- `src/`: retained original UI and new local workspace and report routes.
- `worker/`, `shared/`, `migrations/`: original website engine, scores, ART templates, storage.
- `security/`: corrected Python security controller, adapters, rules, tests and packaged original FRISQ skill.
- `security/local/`: local orchestration, HTTP bridge, configured browser journeys, deterministic ART and comparisons.
- `scripts/local-bridge.ts`, `start_local.py`: loopback-only local integration.
- `docs/evidence/`: actual integration test output.

The recovered documentation and original test history are retained as historical references. They are not proof that this integrated release has passed those tests.
