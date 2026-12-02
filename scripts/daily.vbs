' Launches scripts\daily.ps1 without a console window (used by Task Scheduler).
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.Run "pwsh -NoProfile -ExecutionPolicy Bypass -File """ & dir & "\daily.ps1""", 0, False
