param(
  [string]$SessionId,
  [string]$RetryUpload,
  [string]$Scenario = "unspecified",
  [switch]$Finalize,
  [switch]$AllowDirty,
  [string]$ReportsBranch = "perf-reports"
)

$ErrorActionPreference = "Stop"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$logRoot = Join-Path $env:APPDATA "com.deenminder.clypra\dev_logs"
$perfRoot = Join-Path $repoRoot "perf"
$sessionRoot = Join-Path $perfRoot "sessions"
$r2Bucket = if ([string]::IsNullOrWhiteSpace($env:CLOUDFLARE_R2_BUCKET)) { "clypra-dev-logs" } else { $env:CLOUDFLARE_R2_BUCKET }
$r2ApiBase = "https://api.cloudflare.com/client/v4/accounts/$($env:CLOUDFLARE_ACCOUNT_ID)/r2/buckets/$r2Bucket/objects"

function Publish-RawSession {
  param(
    [string]$RawSessionPath,
    [string]$RawSessionId,
    [string]$RawSha,
    [string]$RawBranch,
    [bool]$RawDirty,
    [string]$RawScenario
  )

  $tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("clypra-r2-" + $RawSessionId)
  $stagingPath = Join-Path $tempRoot "upload"
  $archivePath = Join-Path $tempRoot "events.zip"
  $metaPath = Join-Path $stagingPath "meta.json"
  $stagedArchivePath = Join-Path $stagingPath "events.zip"
  $remoteLocation = "R2 API: $r2Bucket/sessions/$RawSessionId/"

  function Invoke-R2Object {
    param(
      [string]$Method,
      [string]$ObjectKey,
      [string]$FilePath,
      [string]$ContentType
    )

    $escapedKey = (($ObjectKey -split "/") | ForEach-Object { [Uri]::EscapeDataString($_) }) -join "/"
    $url = "$r2ApiBase/$escapedKey"
    $curlArgs = @(
      "--silent", "--show-error", "--fail",
      "--retry", "10", "--retry-all-errors", "--retry-delay", "2",
      "--connect-timeout", "15", "--max-time", "600",
      "--request", $Method,
      "--header", "Authorization: Bearer $($env:CLOUDFLARE_API_TOKEN)"
    )
    if ($Method -eq "PUT") {
      $size = (Get-Item -LiteralPath $FilePath).Length
      $curlArgs += @(
        "--header", "Content-Type: $ContentType",
        "--header", "Content-Length: $size",
        "--data-binary", "@$FilePath"
      )
    } else {
      $curlArgs += @("--output", $FilePath)
    }
    $curlArgs += $url

    & curl.exe @curlArgs 1>$null 2>$null
    if ($LASTEXITCODE -ne 0) {
      throw "Cloudflare R2 API $Method failed for $ObjectKey"
    }
  }

  try {
    if ([string]::IsNullOrWhiteSpace($env:CLOUDFLARE_API_TOKEN)) {
      throw "CLOUDFLARE_API_TOKEN is not set"
    }
    if ([string]::IsNullOrWhiteSpace($env:CLOUDFLARE_ACCOUNT_ID)) {
      throw "CLOUDFLARE_ACCOUNT_ID is not set"
    }

    if (Test-Path -LiteralPath $tempRoot) {
      Remove-Item -LiteralPath $tempRoot -Recurse -Force
    }
    New-Item -ItemType Directory -Force -Path $stagingPath | Out-Null
    Compress-Archive -Path (Join-Path $RawSessionPath "*") -DestinationPath $archivePath -Force
    Copy-Item -LiteralPath $archivePath -Destination $stagedArchivePath -Force

    $archiveHash = (Get-FileHash -LiteralPath $stagedArchivePath -Algorithm SHA256).Hash.ToLowerInvariant()
    $archiveSize = (Get-Item -LiteralPath $stagedArchivePath).Length
    $meta = [ordered]@{
      sessionId = $RawSessionId
      sha = $RawSha
      branch = $RawBranch
      dirty = $RawDirty
      scenario = $RawScenario
      date = (Get-Date).ToUniversalTime().ToString("o")
      archive = "events.zip"
      archiveSize = $archiveSize
      archiveSha256 = $archiveHash
    }
    $meta | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $metaPath -Encoding utf8

    if ($archiveSize -gt 300MB) {
      throw "events.zip exceeds the Cloudflare R2 REST API 300 MB upload limit"
    }
    Invoke-R2Object -Method "PUT" -ObjectKey "sessions/$RawSessionId/events.zip" -FilePath $stagedArchivePath -ContentType "application/zip"
    Invoke-R2Object -Method "PUT" -ObjectKey "sessions/$RawSessionId/meta.json" -FilePath $metaPath -ContentType "application/json"

    $verifyArchivePath = Join-Path $tempRoot "verify-events.zip"
    $verifyMetaPath = Join-Path $tempRoot "verify-meta.json"
    Invoke-R2Object -Method "GET" -ObjectKey "sessions/$RawSessionId/events.zip" -FilePath $verifyArchivePath
    Invoke-R2Object -Method "GET" -ObjectKey "sessions/$RawSessionId/meta.json" -FilePath $verifyMetaPath
    $verifiedArchiveHash = (Get-FileHash -LiteralPath $verifyArchivePath -Algorithm SHA256).Hash.ToLowerInvariant()
    $verifiedMetaHash = (Get-FileHash -LiteralPath $verifyMetaPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ((Get-Item -LiteralPath $verifyArchivePath).Length -ne $archiveSize -or $verifiedArchiveHash -ne $archiveHash) {
      throw "Cloudflare R2 API verification failed for events.zip"
    }
    if ((Get-Item -LiteralPath $verifyMetaPath).Length -ne (Get-Item -LiteralPath $metaPath).Length -or $verifiedMetaHash -ne (Get-FileHash -LiteralPath $metaPath -Algorithm SHA256).Hash.ToLowerInvariant()) {
      throw "Cloudflare R2 API verification failed for meta.json"
    }

    return [pscustomobject]@{
      Status = "uploaded, verified"
      Location = $remoteLocation
      Retry = $false
    }
  } catch {
    Write-Warning ("Raw log upload pending: " + $_.Exception.Message)
    Write-Host ("Retry command: pwsh -File `"$PSCommandPath`" -RetryUpload $RawSessionId")
    return [pscustomobject]@{
      Status = "upload pending"
      Location = $remoteLocation
      Retry = $true
    }
  } finally {
    if (Test-Path -LiteralPath $tempRoot) {
      Remove-Item -LiteralPath $tempRoot -Recurse -Force
    }
  }
}

New-Item -ItemType Directory -Force -Path $sessionRoot | Out-Null

if ([string]::IsNullOrWhiteSpace($SessionId)) {
  $latest = Get-Content -LiteralPath (Join-Path $logRoot "latest") -Raw
  $SessionId = $latest.Trim()
}
if (![string]::IsNullOrWhiteSpace($RetryUpload)) {
  $SessionId = $RetryUpload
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

node (Join-Path $repoRoot "scripts\devlog-report.mjs") $eventsPath | Set-Content -LiteralPath $reportPath -Encoding utf8
$rawLocation = "R2 API: $r2Bucket/sessions/$SessionId/"
Add-Content -LiteralPath $reportPath -Value "`n- Raw logs: $rawLocation (upload pending)"
$rawUpload = Publish-RawSession -RawSessionPath $sessionPath -RawSessionId $SessionId -RawSha $sha -RawBranch $branch -RawDirty $dirty -RawScenario $Scenario
$reportLines = @(Get-Content -LiteralPath $reportPath | Where-Object { $_ -notmatch "^- Raw logs: " })
$reportLines += "- Raw logs: $($rawUpload.Location) ($($rawUpload.Status))"
$reportLines | Set-Content -LiteralPath $reportPath -Encoding utf8
Write-Host "Session: $SessionId"
Write-Host "Commit:  $sha"
Write-Host "Branch:  $branch"
Write-Host "Dirty:   $dirty"
Write-Host "Report:  $reportPath"
Write-Host "Raw:     $($rawUpload.Location) ($($rawUpload.Status))"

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
git add perf
git diff --cached --name-only | ForEach-Object {
  if (!($_ -like "perf/*")) { throw "Refusing to commit outside perf/: $_" }
}
git commit -m "perf: report $SessionId"
git push origin $ReportsBranch
if ($LASTEXITCODE -ne 0) {
  Write-Host "Push failed; the perf commit remains local."
  exit 1
}
Write-Host "Pushed $ReportsBranch. Return to $currentBranch for code work."
