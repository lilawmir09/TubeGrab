@echo off
REM TubeGrab watchdog launcher — detached, no console window.
REM pythonw.exe has no console at all, so closing a console can never kill
REM the watchdog/bot with 0xC000013A (STATUS_CONTROL_C_EXIT) again.
REM The watchdog writes its own log (watchdog.log, rotated 5 MB x 3);
REM nothing is redirected here on purpose.
REM The watchdog refuses to start the bot when no token is configured —
REM set one in the app first: TubeGrab -> Settings -> Telegram bot.
cd /d "%~dp0"
where pythonw.exe >nul 2>&1
if %errorlevel%==0 (
  start "" pythonw.exe "%~dp0watchdog.py"
  goto done
)
if exist "C:\Program Files\Python314\pythonw.exe" (
  start "" "C:\Program Files\Python314\pythonw.exe" "%~dp0watchdog.py"
) else (
  start "" "C:\Program Files\Python314\python.exe" "%~dp0watchdog.py"
)
:done
