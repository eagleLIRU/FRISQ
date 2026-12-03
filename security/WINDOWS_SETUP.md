> Historical reference from the recovered controller. For this integrated package use root README.md and docs/LOCAL.md. Do not overwrite an existing installation using older patch instructions. Historical test counts do not describe this release.

# Windows integration and local verification

## 1. Merge the patch

Open the existing FRISQ repository in Codex. Preserve the original v0.3.0 scanner and gate and any newer legitimate changes. Back up or commit the existing controller files before merging. Copy the corrected Python files and new supporting files beside the launcher, preserving your existing central rules, Projects, Reports and installation. Use `frisq.cmd` from this patch only if the existing launcher does not already run its sibling controller. Do not replace `Install.ps1` or bypass Windows signed-script policy.

## 2. Find the existing tools before installing anything

Use PowerShell or Command Prompt. Existing shared installations are preferred. Check `C:\Security\Tools`, `C:\Security\Environment\Scripts`, PATH and WinGet links, or set explicit process-local paths where an existing executable was found. The controller supports `FRISQ_GITLEAKS_EXE`, `FRISQ_SEMGREP_EXE`, `FRISQ_TRIVY_EXE`, `FRISQ_ZAP_LAUNCHER` and `FRISQ_PYTHON`. Example (replace with a verified existing path):

```powershell
$env:FRISQ_GITLEAKS_EXE = 'C:\Security\Tools\gitleaks.exe'
$env:FRISQ_TRIVY_EXE = 'C:\Security\Tools\trivy.exe'
# Set FRISQ_ZAP_LAUNCHER only if automatic discovery fails.
# Set FRISQ_PYTHON to the existing Python interpreter containing Playwright, if needed.
.\frisq.cmd verify
```

If not found, get the appropriate Windows architecture from the official publisher, check release integrity/checksums where provided and install or extract only the missing tool. Do not assume an executable downloaded correctly or silently pin an untested version.

- Gitleaks: https://github.com/gitleaks/gitleaks/releases/latest
- Trivy: https://github.com/aquasecurity/trivy/releases/latest
- Trivy Windows installation guidance: https://trivy.dev/docs/latest/getting-started/installation/
- ZAP 2.17.0 (reuse the existing installation if present): https://github.com/zaproxy/zaproxy/releases/tag/v2.17.0

ZAP requires Java 17 or later on Windows. See https://www.zaproxy.org/faq/what-operating-systems-are-supported/ . Check `java --version` and `JAVA_HOME`. Reuse a compatible existing Java runtime. If none exists, install a verified Java 17+ package from your approved vendor, set process PATH/JAVA_HOME as needed, and rerun ZAP version and a real passive localhost fixture. Do not claim ZAP is restored merely because Java is installed.

Reuse Semgrep 1.187.0 if still present and working; the previous Codex run reported it but this environment did not retest it. Reuse the existing Playwright package and browser. Install missing browser dependencies only if permitted and needed. Do not evade administrator browser policies.

The controller itself uses only Python's standard library. Playwright is required for the optional runtime worker. `requirements-runtime.txt` identifies that dependency; do not reinstall it if already present. The browser fixture also needs a compatible Chromium browser. Use the standard Playwright browser installation if permitted, or an existing compatible Chromium path through `FRISQ_BROWSER_EXECUTABLE`.

## 3. Execute verification

From the project folder, use the existing compatible Python interpreter. For example, where it is already installed:

```powershell
$env:FRISQ_PYTHON = 'C:\Security\Environment\Scripts\python.exe'
& $env:FRISQ_PYTHON -m unittest -v test_central test_regression
& $env:FRISQ_PYTHON verify_fixtures.py --all-scanners --output windows-fixture-results.json
```

The real fixture harness creates its own temporary checkout, local-only server and isolated temporary config/cache. It intentionally includes fake secrets, a historic canary, a source-code test indicator and a pinned affected dependency. It does not run arbitrary project scripts or test live customers. Trivy's initial vulnerability database download may require permitted network and disk space. The fixture's 72-hour cache policy is only a synthetic test setting, not an approved policy for Kizazi or another project.

The default `--all-scanners` fixture exercises the ZAP passive profile only, not active testing. Active profile plan generation is unit tested, but execution and individual job completion are unverified. Do not enable an active profile on real applications until its actual isolated fixture and evidence handling have been verified and authorised. The current code intentionally does not certify active completion. A browser-only unavailable environment must not be reported as a successful browser test. `--api-only` is available when the task is specifically API verification.

Review every result, not just the script exit status. A nonzero exit means at least one requested fixture failed or was not verified. A real scanner fixture should prove the actual expected synthetic evidence, not merely process execution. Record binary version, output and exit behaviour. Where a fixture differs from the current adapter, correct the adapter using actual evidence and rerun affected tests. Do not broaden scans or silently invent a successful result.

## 4. Actual project configuration

Use `project.example.json` only as a disabled template. Configure actual local checkout, authorised origins, real application paths, test identities, disposable resource markers and owner-approved policy. Preserve existing project configs and review their migration. In particular, add `policy.authorized_by`, exact finding selectors, valid named evidence references, and `coverage_complete` only where established. Configure scanner versions after actual local fixture results. Decide Trivy freshness policy explicitly. Do not fill in Kizazi route or account details from guesses.

A Gitleaks mode finding now carries `gitleaks-dir` or `gitleaks-git`, and older broad rule-only dispositions no longer hide all instances of a rule. Review existing classifications and exceptions using exact current finding identities and evidence. Review the previous gate decisions in light of the improved coverage model; no automatic release policy was selected.

Finally run `frisq.cmd audit <approved-project>`, inspect the JSON and Markdown report, and validate each configured requirement using real evidence. The original FRISQ gate continues to be reported separately. Re-run the original v0.3.0 tests from its actual source; those files were not supplied here. Do not declare the five tools operational until all actual relevant fixtures pass.
