> Historical reference from the recovered controller. For this integrated package use root README.md and docs/LOCAL.md. Do not overwrite an existing installation using older patch instructions. Historical test counts do not describe this release.

# FRISQ — Research-driven engine correction package

This is a **patch to the supplied central controller**, not a replacement for the original FRISQ v0.3.0 scanner and gate. It preserves one Python controller, five integrated tools, the original scanner, twenty control categories, and one combined report. No AI service is used during an audit.

## 1. What was delivered and tested

- `frisq_central.py`: corrected controller, policy evaluation, finding identity, control aggregation, scan adapters, coverage and reporting.
- `browser_checks.py`: isolated read-only Playwright API assertions and optional bounded browser observation. Both modes keep the synthetic marker value and bearer credential out of ordinary output.
- `test_central.py`: the supplied 40 tests, with three assertions/fixtures updated to reflect the stricter evidence and control contracts; none removed.
- `test_regression.py`: 35 new regression tests.
- `verify_fixtures.py`: actual localhost and temporary Git-repository fixtures, including real scanner invocations when available. No mocked scanner execution in its real-tool cases. Only its temporary configuration and environment are isolated using `patch`.
- `gitleaks.toml`: explicit default-rule extension, not a replacement for an existing reviewed central Gitleaks config.
- `semgrep-supplemental.yml`: eight additional local indicators. The original local rules are retained when present. The supplemental YAML was syntax-parsed, but no Semgrep executable was available here to validate the actual engine rules. They must be tested on Windows before being treated as supported coverage.
- `project.example.json`: disabled template; no real project route, credentials, approved requirements or policy are fabricated.
- `test-results.txt`, `fixture-results.json`, `fixture-run.txt`, `fixture-results-integrated-audit.json`: actual results from this environment.
- `WINDOWS_SETUP.md`, `REQUIREMENTS_STATUS.md`, `CODEX_HANDOFF.txt`: integration and remaining verification details.

**Verified here:** 75 unit tests, four real Playwright API scenarios, and the integrated controller's honest handling of unavailable scanners. Actual Java 21, Git, Python and Playwright were present. The installed Chromium was prevented from navigating by administrator policy. Gitleaks, Semgrep, Trivy and ZAP executables were not available; network DNS and an attempted official asset download failed. No claim of all-tool readiness is made.

The real integrated fixture returned `REQUIRES_VERIFICATION`. The original FRISQ scanner executable was not supplied in this environment and was also unavailable in that fixture. Codex's earlier results are historical evidence from its Windows environment, not rerun here.

## 2. Install as a patch, not a rewrite

Keep a backup of the current controller files or a Git working copy. Compare the supplied versions to the current Windows versions and preserve any newer legitimate changes. Put `frisq_central.py`, `browser_checks.py`, `test_central.py`, `test_regression.py`, `verify_fixtures.py`, `gitleaks.toml`, and `semgrep-supplemental.yml` beside the existing repository launcher. Keep existing `semgrep-rules.yml`, `Projects`, `Reports`, original FRISQ v0.3.0 and installed tools. Merge this README into existing documentation if needed. Do not overwrite project configurations with the disabled template. See `WINDOWS_SETUP.md`.

Use the existing launcher if it already invokes the sibling controller. The included `frisq.cmd` is a fallback with that behaviour. `FRISQ_HOME` continues to identify the data/tools directory, defaulting to `C:\Security` on Windows. Existing deployments, scripts and original installation are not modified by the patch.

Run from the repository:

```powershell
.\frisq.cmd verify
.\frisq.cmd audit kizazi
.\frisq.cmd audit kizazi --tool semgrep
.\frisq.cmd audit-all
.\frisq.cmd report kizazi
```

Use the actual approved project name rather than `kizazi` if different. A project must be configured in `FRISQ_HOME\Projects\<name>.json` and explicitly authorised. A missing policy does not prevent collection of safe static evidence, but it does prevent release approval.

## 3. What changed in the evidence model

### Release decisions

An explicitly approved project policy links each requirement to named evidence and, where relevant, exact finding selectors. A confirmed linked violation of a mandatory requirement yields `BLOCK` unless a permitted exact exception applies. A confirmed finding not linked to a policy requirement yields `REQUIRES_VERIFICATION`, not an automatic universal block. A finding explicitly governed by a nonmandatory applicable requirement remains visible and does not automatically block. Potential findings are not automatically blockers; policy may explicitly require their review. An absent/invalid/unapproved policy cannot produce a PASS.

The policy owner must set `policy.authorized_by`. The configured project and its policy are local trusted inputs, not authentication of the owner's identity. Evidence, approval, and policy scope are separate. No universal vulnerability severity threshold is imposed. The selected result model remains `PASS`, `PASS_WITH_ACCEPTED_RISK`, `REQUIRES_VERIFICATION`, `BLOCK`. Exit 0 is the first two; exit 2 is the last two.

### Finding identity and exceptions

Native rule identity, location, source revision or digest where available, package identity/version and endpoint instance identities are preserved without exposing raw secrets. No fallback merge solely because findings share a line, rule or category. Explicit correlations retain all original normalised occurrences; incompatible package identities are not merged. Records without established identity remain separate. Gitleaks findings retain their distinct `gitleaks-dir` and `gitleaks-git` mode identifiers; update older `gitleaks`-only dispositions to exact current mode and identity.

Risk exceptions must cover **all** established linked violation identities for the named requirement, identify the authoriser and justification, and remain unexpired. A finding exception cannot waive an unrelated assertion or missing evidence. Accepted risk changes the release decision, not the technical classification.

Exact `finding_policies` can record a documented legitimate public identifier, historical remediated exposure or false positive, or a confirmed secret/source/configuration finding supported by an owner-reviewed evidence reference. The original scanner classification remains. Rule-wide suppression is deliberately not supported; an exception for one finding must not hide another. These classifications are owner-attested; FRISQ does not inspect the underlying evidence reference automatically.

### Playwright

A positive test must actually retrieve the expected synthetic marker. A negative test requires a matching healthy positive control, a distinct credential or explicitly anonymous actor, and, for authenticated negative actors, a separate healthy actor identity check. Actual protected-marker disclosure establishes an access violation regardless of HTTP status. An ordinary unexpected response, missing record, login page, bad credential or timeout is inconclusive, not a confirmed vulnerability. A configured denial status and absence of the marker with healthy controls satisfy that scoped check only.

API mode remains the default. Browser mode is an optional read-only GET observation of visible body text through an isolated context; it is not general workflow automation. Same-origin requests are bounded, redirects are not followed, service workers and WebSocket routes are blocked; operating-system egress controls remain necessary when inspecting sensitive or untrusted applications. No production runtime testing is implemented. No destructive methods, real account mutations, full OAuth flows, browser-based file uploads or cross-origin business workflows are claimed. Use disposable identities and authorised local or isolated staging services.

### Control coverage

All twenty categories remain. A policy requirement `id` identifies its control, and an optional unique `requirement_id` allows several requirements under that control. All supplied evidence references must be satisfied. A control is not marked fully verified solely because a single assertion passed. `coverage_complete: true` is an explicit owner declaration that the configured applicable requirements encompass the approved scope; all those requirements must be satisfied. Otherwise a satisfied limited requirement yields partial verification. This is not ASVS certification.

Owner-reviewed evidence for controls that scanners cannot independently establish (e.g. backup restoration, operations and deployment records) may be configured as `manual_evidence` entries. These are labelled `OWNER_ATTESTED` and require review/expiry, a reference and authoriser, plus a matching commit where one is supplied. FRISQ does not validate the contents of such external evidence. A declared deployment commit match is distinct from independently proven deployed revision; use reviewed deployment evidence for the latter. No live deployment linkage was established here.

### Scanner status and coverage

Gitleaks uses an explicit local config with default rules extended, records config hash and mode, and checks separate finding/error exits against actual observed behaviour when fixtures are run. Scope is current checkout and locally available Git history, not all remote refs or archive contents.

Semgrep retains analysis diagnostics, suppression counts, scanned/skipped path counts, required paths, ruleset hashes and original severity. A missing required file or any reported analysis error is partial, not clean. The supplemental rule set detects potential patterns only, not comprehensive code security. Use reviewed local rule packs for the application's actual technologies.

Trivy records known affected component/version separately from runtime exploitability; its freshness reader uses `trivy version --format json` with the same configured cache directory. Set `trivy_max_db_age_hours` to an owner-approved value; absent/unreadable/stale data or missing required component targets make the scan partial. The database contract and real metadata are unverified until the real installed version executes. The fixture's 72-hour threshold is synthetic only, not an actual approved policy.

ZAP requires Java 17 or later, an available launcher, an approved local/staging target and explicit spider permission. The default remains bounded passive scanning. The optional `zap_profile: "active"` also requires explicit active permission, an isolated runtime target, an egress restriction declaration and a pinned supported version. The job is bounded and based on documented Automation Framework parameters. Its individual active-job completion is explicitly unverified; this package does not grant clean active-scan coverage. No active target was tested here. A report from a warning/error exit preserves valid alert evidence as partial. No detected site cannot establish runtime coverage. Use the actual Windows fixture results to validate the job and refine evidence before relying on it.

Scanner evidence references `scan:<tool-mode>` mean a completed, pinned scoped operation, not proof that every application property is secure. Configure versions only after local verification. `supported_versions` must be chosen by the project owner based on actual tested binaries. No version is silently approved. A detected but unpinned tool may collect evidence but does not satisfy a required scanner evidence reference.

## 4. Configuration examples (illustrative only)

`project.example.json` is disabled and contains placeholders. Do not copy it over a live project. Each project needs its real authorised path and scope. Below are examples, not an approved Kizazi policy.

```json
{
  "policy": {
    "authorized_by": "REPLACE_WITH_ACTUAL_OWNER",
    "requirements": [
      {"id": "AUTHZ-01", "requirement_id": "AUTHZ-01.private-read", "applicability": "APPLICABLE", "mandatory": true, "evidence": ["owner", "actor", "negative"]},
      {"id": "SUPPLY-01", "requirement_id": "SUPPLY-01.affected-components", "applicability": "APPLICABLE", "mandatory": true, "evidence": ["scan:trivy"], "finding_selectors": [{"tool": "trivy", "finding_type": "COMPONENT_VULNERABILITY"}], "require_potential_review": true}
    ],
    "exceptions": []
  }
}
```

Set `coverage_complete` only when the approved requirements and supporting evidence justify full control-scope verification. For a genuinely non-applicable control use `applicability: "NOT_APPLICABLE"` and a documented reason. Do not automatically mark all controls mandatory. A project with a payment feature must not borrow another project's payment N/A decision.

Fixture example: use `verify_fixtures.py` for exact tested fields. For a real application, replace the path, marker variable and identity with the actual authorised synthetic resource. `kind` supports `http`, `authentication`, `authorization`, `database_permission`, `tenant_isolation`, and `private_storage`. All are scoped read-only assertions; naming a test `database_permission` does not prove database RLS or storage enforcement globally. Use actual owner and other-tenant resources and verified access controls, not invented routes. The actor identity endpoint must show the second actor's own unique synthetic marker. Credentials and marker values belong in `FRISQ_TEST_*` environment variables, not JSON, logs or command history.

Owner-reviewed evidence example (not actual evidence):

```json
{
  "manual_evidence": [
    {"id": "manual:restore-check", "status": "SATISFIED", "authorized_by": "REPLACE_WITH_OWNER", "evidence_reference": "REPLACE_WITH_REVIEWED_RESTORE_RECORD", "reviewed_at": "REPLACE_WITH_ISO_TIMESTAMP", "expires_at": "REPLACE_WITH_ISO_TIMESTAMP", "commit": "REPLACE_WITH_ACTUAL_COMMIT_IF_RELEVANT"}
  ]
}
```

Reference `manual:restore-check` in the appropriate approved requirement. This does not cause an automatic backup restoration or validate its contents. An expired or mismatched evidence record remains unverified.

## 5. Security and operating limits

Do not scan unrelated personal directories or third-party infrastructure. Run active profiles only on isolated authorised targets with outbound restrictions enforced outside FRISQ. Even GET/spider requests can trigger application side effects. Do not grant the engine access to real customer data or production mutation endpoints. Use a trusted local checkout; this controller is not a sandbox for malicious source repositories. Scanner processes may have external dependencies and caches; OS controls remain necessary.

Raw scanner output exists temporarily in the private Reports directory and is deleted on normal exit. Abrupt termination can leave files. Restrict Windows ACLs to the audit operator; this patch does not harden ACLs or guarantee secure erasure or exhaustive redaction. Sanitised rule identifiers and relative paths may themselves be confidential. Review reports before sharing. The controller does not intentionally execute project code, does not auto-remediate, does not auto-install scanners, and does not bypass execution policies.

## 6. References used for implementation verification

Supplied ChatGPT and Perplexity research and source/test files remain the controlling project basis. Additional official documentation was checked for the explicit flag and report-field choices below; reading documentation is not a substitute for real installed-version fixture execution.

- Gitleaks usage and explicit configuration: https://github.com/gitleaks/gitleaks
- Semgrep rule syntax: https://docs.semgrep.dev/writing-rules/rule-syntax
- Trivy version and cache arguments: https://trivy.dev/docs/latest/guide/references/configuration/cli/trivy_version/
- ZAP Automation Framework: https://www.zaproxy.org/docs/automate/automation-framework/
- ZAP report structure: https://www.zaproxy.org/docs/desktop/addons/report-generation/report-traditional-json/
- ZAP active job: https://www.zaproxy.org/docs/desktop/addons/automation-framework/job-ascan/

See `REQUIREMENTS_STATUS.md` for what remains unverified. This patch does not claim every supplied research acceptance test or every tool-specific schema has been exhaustively established.
