' TubeGrab bot autostart - deep-launches the watchdog hidden at logon.
' Place this file (or a shortcut to it) in the Windows Startup folder;
' it runs run_watchdog.cmd from its own folder, hidden, via pythonw.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
sh.Run """" & dir & "\run_watchdog.cmd""", 0, False
