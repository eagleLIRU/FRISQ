# FRISQ — local integration correction update 01

This is an overlay for `FRISQ_Final_Integrated_Source.zip`, not a new installation. Stop FRISQ first. Extract the ZIP contents directly into the existing `FRISQ_Final` directory, accepting replacement of the matching source files. The archive has no enclosing folder. It contains no dependency manifests, executables, credentials, databases, browser binaries, cached files or existing report data. It does not modify the shared `C:\Security` installation. Existing reports remain unchanged; regenerate an ART prompt from a saved report to use the compact format immediately. Run a new audit to receive the updated context and exclusions.

## Changes

- Start and save errors are displayed in the authorisation/start panel. The invalid origin or target field is marked. Optional origin guidance and client validation now explain exact addresses; the backend remains authoritative. The `All applicable` preset no longer selects runtime tools for a source-only target, and switching target types clears the previous origin. Individual scanner selection remains available. Runtime production checks remain restricted.
- The original scanner's known observation messages are retained in normalised findings. Test, rule-definition and generated-bytecode contexts are labelled without blanket suppression. Database table creation remains a potential observation, with guidance to assess the actual database access-control model.
- The exact synthetic AWS-shaped self-test in the shipped original `test_frisq.py` is recognised as legitimate only for the known rule, file, line and verified source hash. The detection and original classification remain in the report. Modified fixtures, other test files, historical Git findings and other rules are not automatically exempted. No credential value is copied into reports or prompts.
- Generated Python cache directories are excluded by the bundled Gitleaks configuration and default source scan exclusions. A custom scanner configuration or project-specific exclusions still take precedence. Test source files remain in scope. Generated directories may contain sensitive material; excluding them limits coverage. The new Gitleaks scope is disclosed in scanner coverage when the packaged config is used.
- Exact duplicate evidence can be consolidated by explicit identity, preserving occurrences; distinct Gitleaks match columns remain distinct, including the two synthetic matches on the original test line. Missing positional evidence does not justify collapsing findings. New original-scanner identities include the known rule message, location, line and current source hash; older reports may lack these identities, so comparisons remain conservative.
- Compact security ART prompts group common fields and give one row per selected original report finding. All previous selected-finding fields, match identity, location, line, severity, classification, evidence references, and relevant occurrence differences remain available; absent/null values are explicitly described as unavailable. Missing/failed check reasons and all applicable incomplete security controls remain included when the existing inclusion option is selected. Combined website/security prompts now have one ART envelope, with separate website evidence, verification guidance and assistant-specific method. Standalone website prompting is unchanged. The full report remains available for export.
- Existing security release gates, disk-space floor, authorization safeguards, original website checks, scanner rules, UI branding, database and report history are preserved. This update does not resolve unrelated dependency advisories or public-deployment blockers.

## Verification performed in the build environment

- All 100 Python controller/local-service tests passed (90 existing + 10 new regression tests).
- All 17 bundled original scanner tests passed on Linux. The Windows symlink test may be skipped as previously observed.
- Replay of the user's 34-finding generated ART prompt: 21,735 bytes / 994 lines to 8,247 bytes / 210 lines (62.1% reduction in UTF-8 bytes). Reconstructed all 34 original finding records, checked every original field value, and retained all five missing-tool reasons and 20 controls. This is a measured text-size reduction, not a measured model-token reduction.
- Five changed TypeScript/TSX files passed TypeScript syntax transpilation; the pure combined website evidence function was executed and verified to preserve selected records. New frontend unit and mocked browser regression tests are included for Windows.
- The package is intentionally not described as a production-verified release. This environment does not have the installed npm dependency tree or external scanners. Full React typecheck, lint, browser regression, real Gitleaks exclusion behaviour and all external scanner/runtime tests must be rerun on the user's installed Windows system. The bundled regex was tested against Windows and POSIX paths; this does not substitute for a real Gitleaks run.

## Verify after overlay

From the existing FRISQ folder in PowerShell:

```powershell
python -m unittest discover -s security -p 'test_*.py'
npm run typecheck
```

Optional focused frontend tests (dependencies are already installed):

```powershell
npm test -- tests/unit/prompts.test.ts
npx --no-install playwright test tests/e2e/local-setup.spec.ts --project=desktop
```

For the full suite, run `3-VERIFY.bat`. Do not reinstall NPM dependencies solely for this update. Use `2-START.bat` to launch. In the existing FRISQ report, regenerate the ART prompt to see compact output; rerun the same authorised audit for updated context, match columns, exclusions and classifications. A source-only audit cannot establish overall application security.
