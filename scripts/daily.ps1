# Unattended daily run: starts Claude Code from the command line to check the watchlist for new
# reports and triage what it finds. It may read, run the data steps and write notes and the report.
# It is not allowed to publish: the deploy command is not on its list of permitted commands.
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
