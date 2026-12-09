#!/usr/bin/env python3
"""TubeGrab bot watchdog — keeps exactly one poller alive, forever.

Telegram allows only ONE getUpdates poller per token: a second one makes both
answer 409 and the bot looks dead. So this supervisor does two jobs:
  * refuse to start a second copy of itself (its own pid lock),
  * restart bot.py whenever it exits, with a short backoff, and clear a stale
    bot.lock so the new instance is not rejected by the single-instance guard.

Launched detached with no console (pythonw.exe where possible, else
DETACHED_PROCESS + CREATE_NEW_PROCESS_GROUP), so closing a console window
can never kill the bot with 0xC000013A (STATUS_CONTROL_C_EXIT) again.
The bot itself is spawned the same detached way.

Run it at logon (Scheduled Task "TubeGrab Bot") and it survives the session.
"""
from __future__ import annotations

import atexit
import logging
import logging.handlers
import os
import subprocess
import sys
import time
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(APP_DIR))

from procutil import pid_alive, read_pid  # noqa: E402
import bot as _bot  # noqa: E402  (token lookup + shared writable DATA_DIR)
PY = sys.executable
# pythonw.exe has no console window at all — prefer it for the child bot.
PYW = str(Path(PY).with_name("pythonw.exe"))
BOT = APP_DIR / "bot.py"
# State files live where bot.py keeps them: the project folder in a dev
# checkout, %APPDATA%\TubeGrab\bot when installed under Program Files.
BOT_LOCK = _bot.DATA_DIR / "bot.lock"
WATCH_LOCK = _bot.DATA_DIR / "watchdog.lock"
LOG_FILE = _bot.DATA_DIR / "watchdog.log"

BACKOFF_MIN = 5
BACKOFF_MAX = 120
# A run shorter than this counts as a crash-loop, not a healthy session.
HEALTHY_RUN_SECONDS = 60

LOG = logging.getLogger("tubegrab-watchdog")


def _setup_logging() -> None:
    # Rotating log: 5 MB x 3 files, same policy as bot.log.
    handler = logging.handlers.RotatingFileHandler(
        LOG_FILE, maxBytes=5 * 1024 * 1024, backupCount=3, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    LOG.addHandler(handler)
    LOG.setLevel(logging.INFO)


def log(msg: str) -> None:
    LOG.info("%s", msg)
    # pythonw.exe has no console (sys.stdout is None) — print only when
    # a console actually exists, otherwise print() itself raises.
    if sys.stdout is not None:
        try:
            print(msg, flush=True)
        except Exception:  # noqa: BLE001 - stdout may vanish under pythonw
            pass


def already_running() -> bool:
    other = read_pid(WATCH_LOCK)
    if not other or other == os.getpid():
        return False
    return pid_alive(other)


def _detached_flags() -> int:
    flags = 0
    if hasattr(subprocess, "DETACHED_PROCESS"):
        flags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    return flags


def run_once() -> int:
    """Launch bot.py detached (no console) and wait; return its exit code."""
    # A leftover lock from a killed process would make bot.py refuse to start.
    stale = read_pid(BOT_LOCK)
    if stale and not pid_alive(stale):
        BOT_LOCK.unlink(missing_ok=True)
        log("cleared stale bot.lock")

    log("launching bot.py")
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1")
    # Prefer pythonw.exe (no console window, immune to 0xC000013A console
    # closes); fall back to python.exe with detached process flags.
    exe = PYW if Path(PYW).exists() else PY
    try:
        proc = subprocess.Popen([exe, str(BOT)], cwd=str(APP_DIR), env=env,
                                stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL,
                                creationflags=_detached_flags(),
                                close_fds=True)
    except OSError as exc:
        log(f"launch failed: {exc}")
        return 1
    return proc.wait()


def main() -> int:
    _setup_logging()
    # No bot token configured (app Settings -> Telegram bot, env var or
    # .env): starting the bot would just crash-loop, so stay down and
    # say so plainly instead of spinning forever.
    if not _bot.load_token():
        log("no bot token configured — set it in the TubeGrab app "
            "(Settings -> Telegram bot); watchdog will not start the bot")
        return 0
    if already_running():
        log("another watchdog is running — exiting")
        return 0
    WATCH_LOCK.write_text(str(os.getpid()), encoding="utf-8")
    atexit.register(lambda: WATCH_LOCK.unlink(missing_ok=True))

    log(f"watchdog up (pid {os.getpid()})")
    backoff = BACKOFF_MIN
    while True:
        started = time.time()
        code = run_once()
        ran_for = time.time() - started
        log(f"bot exited code={code} after {int(ran_for)}s")

        if ran_for > HEALTHY_RUN_SECONDS:
            backoff = BACKOFF_MIN  # it was working; a quick restart is fine
        else:
            backoff = min(backoff * 2, BACKOFF_MAX)  # crash loop: back off
        log(f"restarting in {backoff}s")
        time.sleep(backoff)


if __name__ == "__main__":
    sys.exit(main())
