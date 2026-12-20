param([string]$Branch = "audio-seek-loop")

$ErrorActionPreference = "Stop"

git fetch origin
git checkout $Branch
git pull --ff-only origin $Branch
if ($LASTEXITCODE -ne 0) {
  Write-Host "Pull failed: local changes on Windows?"
  exit 1
}

$sha = (git rev-parse --short HEAD).Trim()
$branchName = (git branch --show-current).Trim()
$dirty = [bool](git status --porcelain)
Write-Host "Running commit $sha on $branchName (dirty=$dirty)"
$env:CLYPRA_GIT_SHA = $sha
$env:CLYPRA_GIT_BRANCH = $branchName
$env:CLYPRA_GIT_DIRTY = if ($dirty) { "true" } else { "false" }

if (git diff --name-only HEAD@{1} HEAD | Select-String "pnpm-lock.yaml") {
  pnpm install
}

cargo check --manifest-path src-tauri/Cargo.toml --features perf-driver --no-default-features --bin clypra
if ($LASTEXITCODE -ne 0) { exit 1 }

pnpm tauri dev
