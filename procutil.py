#!/usr/bin/env python3
"""Process helpers that behave correctly on Windows.

`os.kill(pid, 0)` is NOT a safe liveness probe on Windows: CPython maps every
signal other than CTRL_C_EVENT / CTRL_BREAK_EVENT onto TerminateProcess, so a
"is this pid alive?" check silently KILLS the process it was asking about.
That is how a second bot instance used to murder the running one. Use
`pid_alive()` instead.
"""
from __future__ import annotations

import os

_WAIT_TIMEOUT = 0x00000102  # still running
_SYNCHRONIZE = 0x00100000
_PROCESS_QUERY_LIMITED_INFORMATION = 0x1000


def pid_alive(pid: int) -> bool:
    """True when `pid` is a live process owned by (or visible to) this user."""
    if not pid or pid <= 0:
        return False
    if os.name == "nt":
        import ctypes

        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(
            _SYNCHRONIZE | _PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
        if not handle:
            return False  # gone, or not ours — either way, not usable
        try:
            return kernel32.WaitForSingleObject(handle, 0) == _WAIT_TIMEOUT
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def read_pid(path) -> int:
    """Read a pid from a lock file; 0 when missing or unparsable."""
    try:
        return int(open(path, encoding="utf-8").read().strip() or 0)
    except (OSError, ValueError):
        return 0
