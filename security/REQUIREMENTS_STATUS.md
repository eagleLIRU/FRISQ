> Historical reference from the recovered controller. For this integrated package use root README.md and docs/LOCAL.md. Do not overwrite an existing installation using older patch instructions. Historical test counts do not describe this release.

# Implementation and verification status

This is an honest handoff, not a certification of completion. The supplied research contained provisional claims and incomplete source/fixture evidence. The corrected controller is suitable for integration and focused Windows testing; full release readiness remains unverified.

## FR-001 through FR-020

- FR-001 (versions and contracts): implemented discovery, version pin checks and explicit overrides. Real installed-version contracts remain unverified for Gitleaks, Semgrep, Trivy and ZAP here.
- FR-002 (scope): implemented authorised path/origin and read-only fixture validation; ZAP scoped plan. Real ZAP scope/egress and browser navigation not verified here.
- FR-003 (execution state): unit tested separate failure, partial evidence, findings and non-run states. Actual integrated attempt recorded missing tools honestly.
- FR-004 (structured reports): implemented supported provisional schema checks and tests, including malformed Gitleaks, incomplete Trivy and Semgrep diagnostics. Exhaustive version-specific schemas and malformed individual row recovery are not established; malformed reports may remain failed rather than recover every valid row.
- FR-005 (coverage): required Semgrep paths, Trivy targets, rule/config hashes, separate scope and coverage results. Actual coverage beyond the synthetic API fixture is not fully established.
- FR-006 (secrets): explicit Gitleaks config, separate history/current identity, exact owner-attested disposition. Real canary tests unavailable.
- FR-007 (dependencies): preserve affected component/version and distinct identities; mock data tests pass. Actual Trivy advisory matching and freshness unverified.
- FR-008 (runtime preconditions): healthy matched positive control, valid distinct negative actor, synthetic markers, read-only scope. Real API fixtures pass; browser verification blocked by policy.
- FR-009 (security outcome): real safe denial, disclosure, server error and login-page scenarios passed. Error-response disclosure is separately unit tested. General mutation and workflow security not covered.
- FR-010 (confirmation): evidence-specific runtime disclosure, component-version match, exact owner-reviewed static/secret classification. No exhaustive proof of exploitability or automatic confirmation of every scanner alert.
- FR-011 (identity): unit tested distinct packages, paths, separate same-line findings, preserved occurrences. No inferred cross-tool correlation; native contracts still need real verification.
- FR-012 (severity and confidence): preserve native labels, display severity basis, distinct component/runtime classification. No universal CVSS or contextual risk policy invented.
- FR-013 (applicability): explicit policy applicability and reason for N/A; tested. Actual application applicability requires owner input.
- FR-014 (controls): multiple requirements per control, explicit coverage-complete declarations, owner-attested evidence with validity. Limited passed test remains partial control coverage. Complete ASVS/WSTG mapping and actual project evidence not established.
- FR-015 (release): tested all four decisions; real API fixture proves PASS, BLOCK and REQUIRES_VERIFICATION. Relevant linked findings drive the policy; unlinked confirmed findings require review. Exact actual project policy remains unconfigured.
- FR-016 (exceptions): unit tested exact scope, unrelated findings, incomplete coverage, expiry, preservation of finding and allowed PASS_WITH_ACCEPTED_RISK. Actual authorised exceptions remain owner decisions.
- FR-017 (privacy): tests confirm synthetic markers/credentials not present in ordinary API reports; minimise output and raw temporary files. ACLs, process descendant cleanup and complete redaction not independently established.
- FR-018 (provenance): record commit/working tree, native versions, rule/config digest, DB metadata where available, owner-attested evidence, declared deployment match separated from verified deployment. No actual deployment identity established.
- FR-019 (continuation): actual integrated attempt retained Playwright results and honestly reported unavailable tools; valid findings preserved from nonzero exit cases in unit tests. Exhaustive process/environment errors unverified.
- FR-020 (determinism): tested identical evidence/policy and explicit time produce identical release evaluation; live scanner results can change with source, database or runtime state.

## Original acceptance tests (research IDs retained)

The following are scoped coverage statements, not a claim that all 47 original tests were executed as originally specified. See test files and fixture results for actual cases.

- G1/G2: real current and history canary harness prepared; missing executable, not run successfully. G3: missing tool unit test and real integrated attempt. G4: expected/unknown exit handling unit-tested in part; actual Gitleaks exit fixture pending. G5: exact owner finding disposition unit-tested, real scanner identity pending. G6: synthetic secret omission unit-tested on normalisation. G7: separate modes implemented; actual history fixture pending.
- S1/S2: real positive/negative harness prepared; executable unavailable here. S3: missing rules/invalid scan contract handled, real invalid-rule fixture pending. S4: structured error/partial mocked regression. S5: required path comparison implemented; real skipped-file verification pending. S6: separate same-line unit cases pass. S7: rule count and scope reported; no comprehensive coverage claimed.
- T1: real affected dependency fixture prepared; unavailable executable. T2/T3: package/version and identity handling unit-tested in part; exact CVE variation and real output pending. T4/T5: fresh/stale/unknown metadata unit tests pass; real DB pending. T6: no reported targets yields partial, unit tested; manifest/lockfile distinctions pending. T7: component classification separate from runtime exploitability; tested classification.
- Z1: actual passive fixture prepared; no ZAP executable. Z2: explicit passive-only report scope, active profile kept unverified. Z3: authenticated discovery not implemented. Z4: individual passive-queue completion evidence not established. Z5: bounded plan and authorisation checks implemented; actual egress and active scope unverified. Z6: mock warning exit preserves valid report. Z7: native risk/confidence and instance identity retained; real output pending.
- P1/P2/P3: real API fixture pass, denied access, demonstrated disclosure. P4: invalid actor and same credential mock tests; actual expired-token scenario not separately executed. P5: absent worker check and marker/precondition logic tested; separate real missing-resource case pending. P6: real login-page case passed. P7: configured 404 accepted when healthy controls and marker absence are established; explicit real 404 case pending. P8: isolated contexts and report redaction implemented, real API redaction verified; browser contexts unverified. P9: generic timeout and failed worker outcomes remain inconclusive; explicit real Playwright timeout case pending.
- E1/E2/E3: real scoped PASS, BLOCK, REQUIRES_VERIFICATION cases passed. E4/E5/E6: N/A, exception and potential findings unit tests pass. E7: partial evidence mock and actual missing scanner handling; actual mixed confirmed static findings pending. E8/E9/E10: unit tested identity preservation, separate findings and deterministic policy.

## Follow-up regression scenarios and Perplexity fixture cases

The new 35 unit tests supplement the supplied 40, covering confirmed findings and policy linkage, nonmandatory findings, potential review, exact exceptions, package identity, native report distinctions, protected-marker disclosure, invalid actor, multiple requirements, manual evidence, active scope plan, missing DB targets and more. These are not a one-to-one execution of the 35 proposed research scenarios. In particular, real OAuth, public uploads, passwordless, booking embeds, signed URL issuance/revocation, webhooks, development dependency context, revoked credentials, full browser workflows and actual tenant/database/private-storage integration are not independently verified here. The controller's scoped policy/fixture model supports evidence rather than blanket bans; complete application-specific testing remains necessary.

Perplexity's six fixture protocols are only partially prepared or executed: Gitleaks synthetic current/history prepared; Semgrep positive/negative prepared (strict parsing, silent skips and timeout contracts still need local fixtures); Trivy actual lockfile and metadata prepared (offline missing/stale cache real tests still needed); ZAP passive JSON prepared (unreachable and zero-alert real tests still needed). Do not claim those contracts proven by mocked reports.

## Blockers and decisions

- Four scanner binaries not found here. DNS download failed; a separate official Gitleaks release download failed. Do not substitute fake executables or mock output for real results.
- Java 21 is present here; ZAP itself absent. Windows Java restoration must take place on the user's computer, not claimed performed.
- Chromium navigation was blocked by administrator policy, including a direct navigation without the FRISQ worker. All four browser cases are marked not verified. No bypass attempted.
- Original FRISQ executable/repository tests and original five-rule file were not supplied as runnable source in this environment. Preserve them and rerun locally. The supplied controller tests were run here.
- Actual project policies, versions, freshness thresholds, routes, disposable identities, database/private storage fixtures, release exceptions and deployment linkage remain owner-controlled. No actual Kizazi configuration has been invented.
- ZAP active profile implemented as a bounded opt-in plan but deliberately reports partial until actual job completion can be established. No active testing executed here. No authenticated ZAP discovery, full browser workflow, or destructive action tests are claimed.
- The three existing test expectations updated were broad rule-only finding disposition, unrelated/unnamed exception scope, and a single assertion granting complete control verification. These changes are explained in README.md. New policy approval, exact scope, complete control declarations and distinct authenticated actor health are explicit evidence requirements, not new universal release thresholds.

## Final readiness

The three identified decision-logic defects have focused regression evidence. The corrected engine is an integration-ready patch for the user's existing installation, not a fully verified five-tool release. Use Windows local verification to close remaining scanner contracts, coverage and actual project requirements. No UI, extra scanner, AI dependency, automatic remediation, or production scanning was added.
