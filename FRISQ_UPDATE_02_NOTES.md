# FRISQ Update 02 — storage restriction

Overlay this ZIP on the existing FRISQ_Final folder after Update 01, with the application stopped. No dependency or database changes. Restart using 2-START.bat.

Both packaged Python audit paths no longer require 5 GiB free for an audit. The local activity log records actual workspace free space. Each tool is attempted by default unless a checked volume has zero free bytes; an operator may optionally configure a per-tool minimum in MiB via advanced JSON (see docs/LOCAL.md). Trivy's cache volume is checked separately. A storage-related skip is NOT_RUN, never a pass. Actual Python disk-full errors are reported as failures. External tool failures with no report remain failures; not every external tool exposes a specific disk-full reason. Storage exhaustion can still prevent writing reports. No changes to shared C:\Security or external tools.

Tests: 105 packaged Python tests and 17 original scanner tests passed on Linux, including a real original-scanner worker run with simulated 2 GiB free, a per-tool storage skip, a separate full Trivy cache volume and disk-full error classification. Physical low-space Windows and external scanner tests remain unverified. No frontend changes.
