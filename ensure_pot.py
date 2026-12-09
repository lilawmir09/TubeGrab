#!/usr/bin/env python3
"""Start the bgutil PO-token server if it is not already listening.

YouTube's "Sign in to confirm you're not a bot" wall needs a PO token; the
bgutil server mints them. It is a plain Node process that dies with the
session, so the watchdog calls this on every tick to bring it back.
Idempotent: exits 0 silently when the port already answers.
"""
from __future__ import annotations

import socket
import subprocess
import sys
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
SERVER_DIR = APP_DIR / "pot" / "bgutil-ytdlp-pot-provider-2.0.2" / "server"
PORT = 4416
LOG = APP_DIR / "pot_server.log"
NODE_CANDIDATES = [
    Path(r"C:\Program Files\nodejs\node.exe"),
    Path(os.environ.get("LOCALAPPDATA") or "") / "Programs" / "nodejs" / "node.exe",
]


def listening() -> bool:
    try:
        with socket.create_connection(("127.0.0.1", PORT), timeout=1.5):
            return True
    except OSError:
        return False


def main() -> int:
    if listening():
        return 0

    node = next((str(p) for p in NODE_CANDIDATES if p.exists()), None)
    if not node:
        import shutil

        node = shutil.which("node")
    if not node:
        print("node not found; PO-token server cannot start")
        return 1

    entry = SERVER_DIR / "build" / "main.js"
    if not entry.exists():
        print(f"missing {entry}")
        return 1

    flags = 0
    if hasattr(subprocess, "DETACHED_PROCESS"):
        flags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    with LOG.open("ab") as out:
        subprocess.Popen([node, str(entry), "--port", str(PORT)],
                         cwd=str(SERVER_DIR), stdin=subprocess.DEVNULL,
                         stdout=out, stderr=out, creationflags=flags,
                         close_fds=True)
    print("PO-token server started on port %d" % PORT)
    return 10


if __name__ == "__main__":
    sys.exit(main())
