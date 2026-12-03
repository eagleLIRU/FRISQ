# Integrated source build — verification status

Status: PARTIALLY VERIFIED. Not a production-release approval.

## Integration delivered

Original website React UI, assets, 56 website checks, 3 modes, deterministic scoring, website ART templates and Cloudflare/D1 backend retained. New local target selection, registration, scanner execution/checkpoints, security findings, 20 controls, configured browser journeys, ART prompts, comparison and combined export implemented. Original five scanner adapters and gate preserved. Security decisions and website quality scores are kept distinct.

Architecture decisions: preserve TypeScript website engine and Python controller separately, connect via a private Vite development proxy and Python loopback service; keep local evidence outside the source tree; link optional website report using local browser state; use shallow public GitHub clones; cooperative cancellation; no new required AI provider. Public deployment contains the original website-only backend, not local scanner execution. These are implementation choices within the authorised public/local direction, not a claim of full feature parity online.

## Actual verification in this environment

- 90 Python controller and integration regression tests passed, including 13 new local tests; one original Windows-specific Java fixture was made platform-aware.
- 17 original FRISQ scanner tests passed.
- Four live synthetic Playwright API authorisation scenarios passed (secure, disclosure, server error, login response), with expected gate decisions and redaction.
- TypeScript/TSX syntax transpilation passed on 113 files. This is NOT a project typecheck, lint, production build or browser test.
- Chromium launched, but navigation was blocked by the environment administrator. Two browser security scenarios were inconclusive; the other two did not complete within the attempted run. Extended browser actions are not verified end to end here.
- npm registry DNS resolution failed; offline install also lacked dependencies. React/Cloudflare build, original frontend tests and full integrated UI browser tests could not run.
- Gitleaks, Semgrep, Trivy and ZAP were not installed on the active execution PATH here. Their actual execution in this integrated release was not verified. Earlier Windows fixture results are historical only.
- No Windows launch test, public deployment, live production test or independent security review was performed.

See evidence/ for genuine Python and synthetic API test output and the incomplete browser attempt. The original source history is retained separately and must not be mistaken for current results.

## Remaining release gates

Install original locked npm dependencies on a suitable machine; run the original TypeScript, lint, unit, integration and browser suites; exercise new local UI from start to report, ART export, rerun and comparison with both website and source targets; verify actual browser journeys including approved form and upload/download fixtures; rerun installed scanner fixtures and check scanner version contracts and real project policy. Verify public deployment configuration, quota enforcement and tenant isolation. Resolve the original crawler's documented residual DNS-rebinding risk with verified outbound connection restrictions before public release. Do not set local dev allowlists publicly. Free hosting quotas remain limited.

Coverage limitations: configured browser workflows are not automatic arbitrary application understanding; no external OAuth journey support; public scans retain original HTTP/HTML checks, not local security adapters; shallow GitHub history is incomplete; active/authenticated ZAP completeness is not proven; scanner and rule coverage is finite; no automatic proof of remediation, or guarantee of vulnerability absence. Environment isolation declarations are not independent proof. Only trusted local operators should access this workspace.
