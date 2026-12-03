$ErrorActionPreference = 'Stop'
# Verify this package without modifying C:\Security or overwriting installed scanners.
$python = (Get-Command python -ErrorAction Stop).Source
& $python -m unittest discover -s $PSScriptRoot -p 'test_*.py'
if ($LASTEXITCODE -ne 0) { throw 'Security tests failed.' }
& $python (Join-Path $PSScriptRoot 'frisq_central.py') verify
Write-Host 'Verification lists tool availability; review versions and fixture coverage before use.'
