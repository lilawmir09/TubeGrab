' TubeGrab bot autostart — deep-launches the watchdog hidden at logon, so the
' bot survives every session even when nobody is logged in to a shell.
' run_watchdog.cmd now starts pythonw.exe (no console window), so a console
' close can never kill the bot with 0xC000013A again.
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "C:\Users\ASUS\Desktop\youtube-downloader"
sh.Run """C:\Users\ASUS\Desktop\youtube-downloader\run_watchdog.cmd""", 0, False
