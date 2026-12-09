#!/usr/bin/env python3
"""Ensure the TubeGrab bot is polling — safe to run repeatedly (idempotent).

Called by the Hermes cron watchdog every few minutes.

Rules (strict, to stop the double-spawn noise):
  * watchdog alive  -> do NOTHING, exit 0. Never spawn a second watchdog,
    even if the bot looks dead — the watchdog restarts the bot itself.
  * watchdog dead AND bot alive -> do NOTHING, exit 0. Leave the live bot
    alone; the next tick starts a watchdog once the bot is gone.
  * watchdog dead AND bot dead/stale -> start the watchdog detached and
    exit 10.

Exit codes: 0 = already fine, 10 = started it now, 1 = could not start.
"""
from __future__ import annotations

import subprocess
import sys
from datetime import datetime
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(APP_DIR))

from procutil import pid_alive, read_pid  # noqa: E402

WATCHDOG = APP_DIR / "watchdog.py"
WATCH_LOCK = APP_DIR / "watchdog.lock"
BOT_LOCK = APP_DIR / "bot.lock"
STATUS = APP_DIR / "bot_status.txt"
PYTHON = Path(r"C:\Program Files\Python314\python.exe")
# pythonw.exe: no console window, so a console close can never kill the
# watchdog with 0xC000013A (STATUS_CONTROL_C_EXIT).
PYTHONW = Path(r"C:\Program Files\Python314\pythonw.exe")


def note(msg: str) -> None:
    line = f"{datetime.now():%Y-%m-%d %H:%M:%S} {msg}"
    # Guarded print: under pythonw sys.stdout is None and print() raises.
    if sys.stdout is not None:
        try:
            print(line)
        except Exception:  # noqa: BLE001
            pass
    try:
        with STATUS.open("a", encoding="utf-8") as fh:
            fh.write(line + "\n")
    except OSError:
        pass


def _python() -> str:
    return str(PYTHON) if PYTHON.exists() else sys.executable


def _pythonw_or_python() -> str:
    if PYTHONW.exists():
        return str(PYTHONW)
    return _python()


def main() -> int:
    # The PO-token server is a separate Node process; bring it back too.
    try:
        subprocess.run([_python(), str(APP_DIR / "ensure_pot.py")],
                       cwd=str(APP_DIR), capture_output=True, timeout=90)
    except Exception:  # noqa: BLE001
        pass

    wd_pid = read_pid(WATCH_LOCK)
    bot_pid = read_pid(BOT_LOCK)
    wd_ok = pid_alive(wd_pid)
    bot_ok = pid_alive(bot_pid)

    if wd_ok:
        # Watchdog alive: it owns bot restarts. Do nothing, spawn nothing.
        return 0
    if bot_ok:
        # Bot alive but unsupervised: leave it alone. The next tick will
        # start a watchdog once the bot is actually gone.
        return 0

    # Both dead (or stale locks): clear the stale locks and start the
    # watchdog detached, with no console window.
    note(f"unhealthy (watchdog={wd_pid}/{wd_ok} bot={bot_pid}/{bot_ok}) — starting supervisor")
    for lock, alive in ((WATCH_LOCK, wd_ok), (BOT_LOCK, bot_ok)):
        if lock.exists() and not alive:
            lock.unlink(missing_ok=True)

    flags = 0
    if hasattr(subprocess, "DETACHED_PROCESS"):
        flags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    try:
        subprocess.Popen(
            [_pythonw_or_python(), str(WATCHDOG)], cwd=str(APP_DIR),
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, creationflags=flags, close_fds=True)
    except OSError as exc:
        note(f"failed to start supervisor: {exc}")
        return 1
    note("supervisor started")
    return 10


if __name__ == "__main__":
    sys.exit(main())
