@echo off
REM TubeGrab bot launcher — MANUAL use only. The watchdog is the normal
REM launcher; only the watchdog spawns the bot in day-to-day operation.
REM
REM Token is read by bot.py itself, in this order:
REM   1. TELEGRAM_BOT_TOKEN env var
REM   2. %APPDATA%\TubeGrab\bot-config.json — saved by the app:
REM      TubeGrab -> Settings -> Telegram bot (paste your own BotFather token)
REM   3. a .env file next to bot.py with a TELEGRAM_BOT_TOKEN= line
REM There is NO taskkill here: killing bot.py processes caused 409
REM double-poller fights with the watchdog's instance.
REM If no token is configured anywhere, bot.py exits with a clear error.
setlocal
set "TG_DIR=%~dp0"
cd /d "%TG_DIR%"

REM Detached, no console window: pythonw.exe has no console at all, so
REM closing a console can never kill the bot with 0xC000013A again.
where pythonw.exe >nul 2>&1
if %errorlevel%==0 (
  start "" pythonw.exe "%TG_DIR%bot.py"
  goto done
)
where python.exe >nul 2>&1
if %errorlevel%==0 (
  start "" python.exe "%TG_DIR%bot.py"
  goto done
)
if exist "C:\Program Files\Python314\pythonw.exe" (
  start "" "C:\Program Files\Python314\pythonw.exe" "%TG_DIR%bot.py"
  goto done
)
if exist "C:\Program Files\Python314\python.exe" (
  start "" "C:\Program Files\Python314\python.exe" "%TG_DIR%bot.py"
  goto done
)
echo ERROR: Python 3.12+ not found. Install it from python.org (tick "Add python to PATH"),
echo then set your bot token in the TubeGrab app: Settings -^> Telegram bot.
exit /b 1

:done
echo Bot starting (see bot.log). If it stops at once, the token is missing or wrong.
