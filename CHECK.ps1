[CmdletBinding()]
param(
  [string] $Python = 'python',
  [string] $ReportDirectory = (Join-Path $PSScriptRoot '..\final-audit'),
  [string] $ReleaseManifest,
  [string[]] $Browsers = @('msedge', 'chrome')
)

$ErrorActionPreference = 'Stop'
if ($Browsers.Count -eq 0) { throw 'Specify at least one browser.' }
$destination = [IO.Path]::GetFullPath($ReportDirectory)
$repo = (Resolve-Path -LiteralPath $PSScriptRoot).Path
if ($destination.StartsWith((Join-Path $repo 'docs') + '\', [StringComparison]::OrdinalIgnoreCase) -or
    $destination -eq (Join-Path $repo 'docs')) {
  throw 'Store diagnostics outside docs.'
}
if ($ReleaseManifest) { $ReleaseManifest = (Resolve-Path -LiteralPath $ReleaseManifest).Path }
New-Item -ItemType Directory -Force -Path $destination | Out-Null
$settings = @{}
foreach ($name in 'WM_RELEASE_MANIFEST','WM_EVIDENCE','WM_BROWSERS','WM_BROWSER') {
  $settings[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

function Run-Check([string] $Executable, [string[]] $Arguments, [string] $Log) {
  $outfile = Join-Path $destination $Log
  & $Executable @Arguments *> $outfile
  if ($LASTEXITCODE -ne 0) { throw "Check failed. See $outfile" }
  Write-Output "PASS $Log"
}

Push-Location -LiteralPath $repo
try {
  $env:WM_RELEASE_MANIFEST = $ReleaseManifest
  $env:WM_EVIDENCE = Join-Path $destination 'fixtures'
  $env:WM_BROWSERS = $Browsers -join ','
  Run-Check 'node' @('--test','tests/catalog-checks.mjs','tests/gallery-static.mjs') 'catalog.txt'
  Run-Check $Python @('tests/media-integrity.py','--report',(Join-Path $destination 'media.json')) 'media.txt'
  Run-Check $Python @('-B','-m','unittest','discover','-s','tools','-p','test_photo_intake.py') 'photo-intake.txt'
  foreach ($browser in $Browsers) {
    $env:WM_BROWSER = $browser
    Run-Check 'node' @('tests/gallery-rows.cjs') "gallery-$browser.txt"
    Run-Check 'node' @('tests/gallery-expansion.cjs') "expansion-$browser.txt"
    Run-Check 'node' @('tests/filled.cjs') "filled-$browser.txt"
    Run-Check 'node' @('tests/video.cjs') "video-$browser.txt"
  }
  Run-Check 'node' @('tests/acceptance.cjs') 'regression.txt'
} finally {
  Pop-Location
  foreach ($name in $settings.Keys) {
    [Environment]::SetEnvironmentVariable($name, $settings[$name], 'Process')
  }
}
