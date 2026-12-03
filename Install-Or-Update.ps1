# FRISQ source update. No external downloads and no scanner installation.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$ZipPath,
    [Parameter(Mandatory=$true)][string]$Destination
)
$ErrorActionPreference = 'Stop'
$zip = (Resolve-Path -LiteralPath $ZipPath).Path
if (-not (Test-Path -LiteralPath $zip -PathType Leaf)) { throw 'Source ZIP not found.' }
$destinationFull = [IO.Path]::GetFullPath($Destination).TrimEnd([IO.Path]::DirectorySeparatorChar)
if ([IO.Path]::GetPathRoot($destinationFull).TrimEnd('\') -eq $destinationFull.TrimEnd('\')) { throw 'Destination cannot be a drive root.' }
$parent = Split-Path -Parent $destinationFull
$leaf = Split-Path -Leaf $destinationFull
if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
$pythonCmd = Get-Command python -ErrorAction Stop
$python = $pythonCmd.Source
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$stage = Join-Path $parent ('.' + $leaf + '-stage-' + [guid]::NewGuid().ToString('N'))
$backup = Join-Path $parent ($leaf + '-backup-' + $stamp + '-' + [guid]::NewGuid().ToString('N').Substring(0,6))
$oldMoved = $false
$newMoved = $false
try {
    New-Item -ItemType Directory -Path $stage | Out-Null
    Expand-Archive -LiteralPath $zip -DestinationPath $stage -Force
    $root = $stage
    if (-not (Test-Path -LiteralPath (Join-Path $root 'security/frisq_central.py'))) {
        $candidates = @(Get-ChildItem -LiteralPath $stage -Directory)
        if ($candidates.Count -eq 1 -and (Test-Path -LiteralPath (Join-Path $candidates[0].FullName 'security/frisq_central.py'))) { $root = $candidates[0].FullName }
        else { throw 'Invalid FRISQ ZIP: controller missing.' }
    }
    Push-Location $root
    try {
        & $python -m unittest discover -s security -p 'test_*.py'
        if ($LASTEXITCODE -ne 0) { throw 'Staged Python regression failed. Existing installation unchanged.' }
        & $python -m unittest discover -s security/original/FRISQ-main/frisq/tests -p 'test_*.py'
        if ($LASTEXITCODE -ne 0) { throw 'Original scanner tests failed. Existing installation unchanged.' }
    } finally { Pop-Location }
    if ($root -ne $stage) { throw 'Source ZIP must contain FRISQ files at its root.' }
    if (Test-Path -LiteralPath $destinationFull) {
        Move-Item -LiteralPath $destinationFull -Destination $backup
        $oldMoved = $true
    }
    Move-Item -LiteralPath $stage -Destination $destinationFull
    $newMoved = $true
    # Preserve runtime data but do not bundle it in release ZIPs.
    if ($oldMoved) {
        foreach ($name in @('Projects','Reports','Tools','Environment','workspaces')) {
            $from = Join-Path $backup $name
            $to = Join-Path $destinationFull $name
            if (Test-Path -LiteralPath $from) {
                if (Test-Path -LiteralPath $to) { throw "Runtime data collision: $name" }
                Copy-Item -LiteralPath $from -Destination $to -Recurse -Force
            }
        }
    }
    Push-Location $destinationFull
    try {
        & $python -m unittest discover -s security -p 'test_*.py'
        if ($LASTEXITCODE -ne 0) { throw 'Installed regression verification failed.' }
    } finally { Pop-Location }
    Write-Host 'FRISQ source update verified.'
    Write-Host "Installation: $destinationFull"
    if ($oldMoved) { Write-Host "Backup retained: $backup" }
    Write-Host 'External scanners, Supabase connectivity and browser execution still require separate checks.'
} catch {
    Write-Warning 'Update failed. Attempting rollback.'
    if ($newMoved -and (Test-Path -LiteralPath $destinationFull)) { Remove-Item -LiteralPath $destinationFull -Recurse -Force }
    if ($oldMoved -and (Test-Path -LiteralPath $backup)) { Move-Item -LiteralPath $backup -Destination $destinationFull }
    throw
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
