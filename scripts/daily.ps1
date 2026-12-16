# Unattended daily run: starts Claude Code from the command line to check the watchlist for new
# reports and triage what it finds. It may read, run the data steps and write notes and the report.
# Claude itself is not allowed to publish: the deploy command is not on its list of permitted
# commands. After it finishes, a fixed step (scripts/publish-if-changed.mjs) compares the corpus on
# this machine with the live site and publishes only when they differ. The run never adds cases, so
# what goes live is upstream changes plus whatever was approved and merged in a session.
# Registered in Windows Task Scheduler as "AI Breach Vis daily" (see scripts/register-daily.ps1).
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$logDir = Join-Path $root 'data\work\daily'
New-Item -ItemType Directory -Force $logDir | Out-Null
$stamp = Get-Date -Format 'yyyy-MM-dd'
$log = Join-Path $logDir "$stamp.log"
$claude = Join-Path $env:USERPROFILE '.local\bin\claude.exe'
if (-not (Test-Path $claude)) { $claude = 'claude' }
$prompt = Get-Content -Raw (Join-Path $root 'pipeline\daily-prompt.txt')

# Use the signed-in Claude account, not the API key in the environment (that account has no credit).
Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue

"=== Started$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" | Add-Content $log
$prompt | & $claude --print --permission-mode acceptEdits --allowedTools 'Read' 'Write' 'Edit' 'Grep' 'Glob' 'Bash(npm run data:*)' 'Bash(node pipeline/*)' 2>&1 | Add-Content $log
"=== Finished $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') exit $LASTEXITCODE ===" | Add-Content $log

# Publish, if the corpus here differs from the live site. Runs even when the step above failed
# (for example an expired sign-in), so approved changes still go out.
"=== Publish check started $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" | Add-Content $log
& node pipeline/compile.mjs 2>&1 | Select-Object -Last 1 | Add-Content $log
& node scripts/publish-if-changed.mjs 2>&1 | Add-Content $log
"=== Publish check finished $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') exit $LASTEXITCODE ===" | Add-Content $log
