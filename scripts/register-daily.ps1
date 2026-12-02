# Create (or replace) the Windows scheduled task that runs scripts/daily.ps1 every day at 3:00 am.
# Runs as the signed-in user, so it needs this account to be logged in; if the computer was off or
# asleep at 3 am it runs as soon as it can afterwards.
# Remove it with: Unregister-ScheduledTask -TaskName 'AI Breach Vis daily' -Confirm:$false
$name = 'AI Breach Vis daily'
$script = Join-Path $PSScriptRoot 'daily.ps1'
$pwsh = (Get-Command pwsh -ErrorAction SilentlyContinue)?.Source ?? 'powershell.exe'
$action = New-ScheduledTaskAction -Execute $pwsh -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`"" -WorkingDirectory (Split-Path -Parent $PSScriptRoot)
$trigger = New-ScheduledTaskTrigger -Daily -At '3:00AM'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Description 'Checks the watchlist for new reports of AI systems overstepping and triages them. Does not publish.' -Force | Out-Null
Get-ScheduledTask -TaskName $name | Get-ScheduledTaskInfo | Select-Object TaskName, NextRunTime, LastRunTime, LastTaskResult | Format-List
