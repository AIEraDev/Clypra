param(
  [string]$SessionId,
  [switch]$Finalize,
  [switch]$AllowDirty,
  [string]$ReportsBranch = "perf-reports"
)

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$logRoot = Join-Path $env:APPDATA "com.deenminder.clypra\dev_logs"
$perfRoot = Join-Path $repoRoot "perf"
$sessionRoot = Join-Path $perfRoot "sessions"

New-Item -ItemType Directory -Force -Path $sessionRoot | Out-Null

if ([string]::IsNullOrWhiteSpace($SessionId)) {
  $latest = Get-Content -LiteralPath (Join-Path $logRoot "latest") -Raw
  $SessionId = $latest.Trim()
}

$sessionPath = Join-Path $logRoot $SessionId
$eventsPath = Join-Path $sessionPath "events.jsonl"
if (!(Test-Path -LiteralPath $eventsPath)) {
  throw "Missing session log: $eventsPath"
}

$sha = (git rev-parse --short HEAD).Trim()
$branch = (git branch --show-current).Trim()
$dirty = [bool](git status --porcelain)
if ($dirty -and !$AllowDirty) {
  throw "Refusing to write a performance entry from a dirty worktree. Commit/pull the tested build first, or pass -AllowDirty for an explicitly labeled baseline."
}
$reportPath = Join-Path $sessionRoot "$SessionId.md"

node (Join-Path $repoRoot "scripts\devlog-report.mjs") $eventsPath --output $reportPath
Write-Host "Session: $SessionId"
Write-Host "Commit:  $sha"
Write-Host "Branch:  $branch"
Write-Host "Dirty:   $dirty"
Write-Host "Report:  $reportPath"

if (!$Finalize) {
  Write-Host "Analysis report generated. Add the PERF_LOG.md entry, then rerun with -Finalize."
  exit 0
}

$perfLog = Join-Path $perfRoot "PERF_LOG.md"
if (!(Test-Path -LiteralPath $perfLog)) {
  throw "Missing $perfLog. Add the required analysis entry before finalizing."
}

$currentBranch = (git branch --show-current).Trim()
git switch $ReportsBranch 2>$null
if ($LASTEXITCODE -ne 0) {
  git switch -c $ReportsBranch origin/master
}
git add perf scripts/perf-cycle.ps1
git diff --cached --name-only | ForEach-Object {
  if ($_ -notlike "perf/*" -and $_ -ne "scripts/perf-cycle.ps1") { throw "Refusing to commit outside allowed report paths: $_" }
}
git commit -m "perf: report $SessionId"
git push origin $ReportsBranch
if ($LASTEXITCODE -ne 0) {
  Write-Host "Push failed; the perf commit remains local."
  exit 1
}
Write-Host "Pushed $ReportsBranch. Return to $currentBranch for code work."
