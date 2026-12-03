$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'APPLY-UPDATE.bat')
exit $LASTEXITCODE
