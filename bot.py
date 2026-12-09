#!/usr/bin/env python3
"""TubeGrab Telegram bot — send a link, get the file back.

Long-polls the Telegram Bot API (no extra deps). Every download is compressed
to fit Telegram's upload ceiling unless the user asks for full quality.

Downloads run in a single worker thread + queue (max 1 download at a time),
so the poll loop stays responsive: /status, /q, /size, /cookies and /audio
answer even while a download is running.

Commands
    /start            help
    /q <480|720|1080> default max height
    /size <MB>        target size ceiling (default 45)
    /audio            toggle audio-only mode
    /status           current settings + engine health

Any URL sent as a message gets downloaded and returned as video/document.
Settings (/q, /size, /audio) persist in bot_settings.json next to this file
and are reloaded on start, so a restart no longer resets them.

Output directory (unified): ~/Downloads/TubeGrab — the same folder the
download engine (tgdl.py) uses by default. Do not change one without the
other.
"""
from __future__ import annotations

import atexit
import json
import logging
import logging.handlers
import os
import queue
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(APP_DIR))

import tgdl  # noqa: E402
import procutil  # noqa: E402

API = "https://api.telegram.org/bot{token}/{method}"
LOG = logging.getLogger("tubegrab")
# Unified output dir: ~/Downloads/TubeGrab (tgdl.py uses the same default).
DOWNLOAD_DIR = Path.home() / "Downloads" / "TubeGrab"
TELEGRAM_MAX = 48 * 1024 * 1024  # leave headroom under the 50 MB ceiling
URL_RE = re.compile(r"https?://[^\s<>\"']+")

def _data_dir() -> Path:
    """Writable dir for bot state (log, lock, settings, token config).

    The project folder is writable in a dev checkout, but the published
    installer puts bot.py under Program Files (read-only for a normal
    user), so fall back to %APPDATA%\\TubeGrab\\bot there.
    """
    probe = APP_DIR / ".writable-test"
    try:
        probe.write_text("x", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return APP_DIR
    except OSError:
        d = Path(os.environ.get("APPDATA") or Path.home()) / "TubeGrab" / "bot"
        d.mkdir(parents=True, exist_ok=True)
        return d


DATA_DIR = _data_dir()
# Where the desktop app saves the user's own bot token
# (Settings -> Telegram bot): %APPDATA%\TubeGrab\bot-config.json.
APP_CONFIG_FILE = (Path(os.environ.get("APPDATA") or Path.home())
                   / "TubeGrab" / "bot-config.json")

SETTINGS_FILE = DATA_DIR / "bot_settings.json"
BOT_TOKEN_RE = re.compile(r"^\d{8,10}:[A-Za-z0-9_-]{35}$")


def load_token() -> str:
    """Bot token, in priority order. The value is never logged.

    1. TELEGRAM_BOT_TOKEN env var
    2. bot-config.json written by the desktop app (per user, in userData)
    3. bot-config.json next to this file (dev)
    4. .env next to this file (dev, TELEGRAM_BOT_TOKEN=...)
    """
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    if token:
        return token
    for cfg in (APP_CONFIG_FILE, DATA_DIR / "bot-config.json",
                APP_DIR / "bot-config.json"):
        try:
            data = json.loads(cfg.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("token"), str):
                t = data["token"].strip()
                if t:
                    return t
        except (OSError, ValueError):
            pass
    env = APP_DIR / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            if line.startswith("TELEGRAM_BOT_TOKEN="):
                return line.split("=", 1)[1].strip()
    return ""
DEFAULT_SETTINGS = {
    "quality": 720,
    "max_mb": 45.0,
    "audio_only": False,
}


def load_settings() -> dict:
    """Load persisted settings; fall back to defaults on any problem."""
    try:
        data = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return dict(DEFAULT_SETTINGS)
        settings = dict(DEFAULT_SETTINGS)
        q = data.get("quality", settings["quality"])
        if isinstance(q, int) and 144 <= q <= 2160:
            settings["quality"] = q
        mb = data.get("max_mb", settings["max_mb"])
        if isinstance(mb, (int, float)) and mb >= 0:
            settings["max_mb"] = float(mb)
        ao = data.get("audio_only", settings["audio_only"])
        if isinstance(ao, bool):
            settings["audio_only"] = ao
        return settings
    except (OSError, ValueError):
        return dict(DEFAULT_SETTINGS)


def save_settings() -> None:
    """Persist STATE atomically (temp file + replace) on every change."""
    tmp = SETTINGS_FILE.with_suffix(".json.tmp")
    try:
        tmp.write_text(json.dumps(STATE, ensure_ascii=False, indent=2),
                       encoding="utf-8")
        os.replace(tmp, SETTINGS_FILE)
    except OSError as exc:
        LOG.warning("could not save settings: %s", exc)


STATE = load_settings()

HELP = """*TubeGrab* — لینک بفرست، فایل بگیر 🎬

لینک بفرست، فایل بگیر — یوتیوب و شورتس، ریلز اینستاگرام، تیکتاک، X،
فیسبوک، ردیت، ویمئو، دیلی‌موشن، توییچ (کلیپ و VOD)، ساندکلاد، آپارات،
نماوا، فیلمنت، رادیوجوان، پینترست، اسنپ‌چت، لینکدین، تامبلر، بیلیبیلی،
اسپاتیفای (فقط صدا)، کیک، رامبل، اودیسی، VK، پست‌های عمومی تلگرام
و بقیه سایت‌ها — لینک ناشناخته هم با yt-dlp امتحان میشه.
فایل دانلود میشه و اگه از سقف حجم بزرگ‌تر باشه خودکار فشرده میشه
تا مستقیم تو تلگرام باز بشه.

*دستورها:*
/q 480 | 720 | 1080 — کیفیت پیش‌فرض
/size 20 — سقف حجم به مگابایت (۰ = بدون فشرده‌سازی)
/audio — حالت فقط صدا (mp3)
/cookies — وضعیت لاگین اینستاگرام و یوتیوب
/status — تنظیمات و وضعیت موتور

⚠️ ریلز اینستاگرام و پست‌های خصوصی بدون لاگین دانلود نمی‌شن.
یک‌بار تو *اپ TubeGrab* → Settings → Account لاگین کن،
این باتم از همون کوکی‌ها استفاده می‌کنه.
"""


def _short_exc(exc: BaseException) -> str:
    """One short single-line summary of an exception (no traceback)."""
    return " ".join(str(exc).split())[:160] or exc.__class__.__name__


def log_setup() -> None:
    # Rotating log: 5 MB x 3 files (bot.log, bot.log.1, bot.log.2, bot.log.3).
    # The old unrotated bot.log grew past 31 MB / 500k lines.
    handlers: list[logging.Handler] = [
        logging.handlers.RotatingFileHandler(
            DATA_DIR / "bot.log", maxBytes=5 * 1024 * 1024, backupCount=3,
            encoding="utf-8"),
    ]
    # pythonw.exe has no console (sys.stdout is None) — only attach a
    # StreamHandler when a console actually exists.
    if sys.stdout is not None:
        handlers.append(logging.StreamHandler(sys.stdout))
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        handlers=handlers,
    )


class Job:
    """One queued download, with the settings snapshotted at enqueue time."""

    def __init__(self, chat_id: int, url: str, settings: dict) -> None:
        self.chat_id = chat_id
        self.url = url
        self.settings = settings


class Bot:
    def __init__(self, token: str) -> None:
        self.token = token
        self.offset = 0
        # One download at a time; the rest wait in the queue. The worker
        # thread does the blocking download/upload so the poll loop (this
        # thread) keeps answering /status, /q, /size and /cookies.
        self.jobs: queue.Queue[Job] = queue.Queue()
        self._busy = threading.Event()
        worker = threading.Thread(target=self._worker_loop, daemon=True,
                                  name="tubegrab-worker")
        worker.start()

    # -- Telegram API ----------------------------------------------------

    def call(self, method: str, **params):
        url = API.format(token=self.token, method=method)
        data = json.dumps(params).encode() if params else None
        req = urllib.request.Request(
            url, data=data,
            headers={"Content-Type": "application/json"} if data else {})
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read().decode())

    def upload(self, method: str, fields: dict, file_field: str, path: Path):
        """multipart/form-data upload without external deps."""
        boundary = "----TubeGrab" + os.urandom(8).hex()
        body = bytearray()
        for key, val in fields.items():
            body += f"--{boundary}\r\n".encode()
            body += f'Content-Disposition: form-data; name="{key}"\r\n\r\n'.encode()
            body += f"{val}\r\n".encode()
        body += f"--{boundary}\r\n".encode()
        body += (f'Content-Disposition: form-data; name="{file_field}"; '
                 f'filename="{path.name}"\r\n').encode()
        body += b"Content-Type: application/octet-stream\r\n\r\n"
        body += path.read_bytes()
        body += f"\r\n--{boundary}--\r\n".encode()

        url = API.format(token=self.token, method=method)
        req = urllib.request.Request(
            url, data=bytes(body),
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
        with urllib.request.urlopen(req, timeout=1800) as resp:
            return json.loads(resp.read().decode())

    def send(self, chat_id: int, text: str, **extra):
        try:
            return self.call("sendMessage", chat_id=chat_id, text=text,
                             parse_mode="Markdown", **extra)
        except urllib.error.HTTPError:
            # Markdown can choke on odd characters — retry as plain text.
            return self.call("sendMessage", chat_id=chat_id, text=text, **extra)

    def updates(self, timeout: int = 50):
        try:
            data = self.call("getUpdates", offset=self.offset,
                             timeout=timeout, allowed_updates=["message"])
        except urllib.error.HTTPError as exc:
            if exc.code == 409:
                LOG.error("409 Conflict — another process is polling this token")
                time.sleep(5)
            else:
                LOG.warning("getUpdates HTTP %s", exc.code)
            return []
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            # Transient network blip — one short line, never a traceback.
            # The old code logged a full traceback per blip (15k+ in bot.log).
            LOG.warning("getUpdates transient network error: %s", _short_exc(exc))
            time.sleep(5)  # backoff: without this a DNS blip spins getUpdates hundreds of times/sec
            return []
        for upd in data.get("result", []):
            self.offset = upd["update_id"] + 1
            yield upd

    # -- download queue --------------------------------------------------

    def queue_position(self) -> int:
        """Jobs ahead of a newly enqueued one (running + waiting)."""
        return self.jobs.qsize() + (1 if self._busy.is_set() else 0)

    def enqueue(self, chat_id: int, url: str) -> None:
        ahead = self.queue_position()
        self.jobs.put(Job(chat_id, url, dict(STATE)))
        if ahead:
            # A download is already running (or queued): tell the user
            # where this link stands instead of going silent.
            self.send(chat_id,
                      f"⏳ در صف دانلود، موقعیت {ahead + 1} "
                      f"(الان {ahead} دانلود جلوتره)")

    def _worker_loop(self) -> None:
        while True:
            job = self.jobs.get()
            self._busy.set()
            try:
                self.deliver(job.chat_id, job.url, job.settings)
            except Exception:  # noqa: BLE001
                LOG.exception("download worker crashed")
            finally:
                self._busy.clear()
                self.jobs.task_done()

    # -- message handling ------------------------------------------------

    def handle(self, msg: dict) -> None:
        chat_id = msg["chat"]["id"]
        text = (msg.get("text") or "").strip()
        if not text:
            return
        LOG.info("chat %s: %s", chat_id, text[:120])

        if text.startswith("/start") or text.startswith("/help"):
            self.send(chat_id, HELP)
            return

        if text.startswith("/status"):
            info = tgdl.engine_info()
            queued = self.jobs.qsize()
            busy = "در حال دانلود" if self._busy.is_set() else "آزاد"
            self.send(
                chat_id,
                f"*وضعیت*\n"
                f"• کیفیت: {STATE['quality']}p\n"
                f"• سقف حجم: {STATE['max_mb']:g} MB\n"
                f"• فقط صدا: {'بله' if STATE['audio_only'] else 'خیر'}\n"
                f"• دانلود: {busy} ({queued} در صف)\n"
                f"• کوکی لاگین: {'✅ داره' if tgdl._default_cookies_file() else '❌ نداره'}\n"
                f"• yt-dlp: {'✅' if info['ytdlp'] else '❌'}\n"
                f"• ffmpeg: {'✅' if info['ffmpeg'] else '❌'}")
            return

        if text.startswith("/cookies"):
            cf = tgdl._default_cookies_file()
            if cf:
                size = Path(cf).stat().st_size
                self.send(chat_id, f"✅ کوکی لاگین موجوده ({size} بایت)\n"
                                   f"`{cf}`\n"
                                   "اینستاگرام و پست‌های خصوصی باید کار کنن.")
            else:
                self.send(chat_id, "❌ کوکی لاگین نداری.\n"
                                   "اپ TubeGrab رو باز کن → Settings → Account → "
                                   "Sign in to Instagram، یک‌بار لاگین کن.")
            return

        if text.startswith("/q"):
            parts = text.split()
            if len(parts) == 2 and parts[1].isdigit():
                q = int(parts[1])
                # Mirror load_settings' range guard (144..2160); 0 = "best,
                # no cap" (tgdl.py --quality 0 / max_height=None downstream).
                if q == 0 or 144 <= q <= 2160:
                    STATE["quality"] = q
                    save_settings()
                    self.send(chat_id,
                              "کیفیت شد بهترین (بدون سقف) ✅" if q == 0
                              else f"کیفیت شد {q}p ✅")
                else:
                    self.send(chat_id,
                              "کیفیت باید ۰ (بهترین) یا بین ۱۴۴ تا ۲۱۶۰ باشه.\n"
                              "مثال: `/q 1080`")
            else:
                self.send(chat_id, "مثال: `/q 1080`")
            return

        if text.startswith("/size"):
            parts = text.split()
            try:
                mb = float(parts[1])
                if mb < 0 or mb > 500:
                    raise ValueError
                STATE["max_mb"] = mb
                save_settings()
                self.send(chat_id, f"سقف حجم شد {STATE['max_mb']:g} MB ✅")
            except (IndexError, ValueError):
                self.send(chat_id, "مثال: `/size 20` — سقف حجم ۰ تا ۵۰۰ مگابایت (۰ = بدون فشرده‌سازی)")
            return

        if text.startswith("/audio"):
            STATE["audio_only"] = not STATE["audio_only"]
            save_settings()
            self.send(chat_id, "حالت صدا: " +
                      ("روشن 🎵" if STATE["audio_only"] else "خاموش 🎬"))
            return

        urls = URL_RE.findall(text)
        if not urls:
            self.send(chat_id, "لینک پیدا نکردم. یه URL بفرست.")
            return

        for url in urls[:3]:
            self.enqueue(chat_id, url)

    def deliver(self, chat_id: int, url: str, settings: dict | None = None) -> None:
        """Runs in the worker thread: probe, download, upload. Blocking."""
        settings = settings or dict(STATE)
        site = tgdl.site_of(url)
        self.send(chat_id, f"⏳ در حال دانلود از {site}…")
        if site == "Spotify":
            self.send(chat_id, "🎵 اسپاتیفای فقط صدا دانلود میشه.")
        started = time.time()
        try:
            meta = tgdl.probe(url, timeout=90)
            title = meta.get("title") or "video"
            self.send(chat_id, f"🎬 {title}\n⏳ دانلود شروع شد…")
        except Exception as exc:  # noqa: BLE001
            LOG.warning("probe failed: %s", _short_exc(exc))
            title = "video"

        max_mb = settings["max_mb"] if settings["max_mb"] > 0 else None
        try:
            result = tgdl.download(
                url, DOWNLOAD_DIR,
                max_mb=max_mb,
                max_height=settings["quality"] or None,
                audio_only=settings["audio_only"],
                cookies_file=tgdl._default_cookies_file(),
            )
        except Exception as exc:  # noqa: BLE001
            LOG.error("download failed: %s", _short_exc(exc))
            msg = str(exc)
            hint = ""
            low = msg.lower()
            if "empty media response" in low or "login" in low:
                hint = ("\n\n🔒 این پست لاگین می‌خواد. تو اپ TubeGrab → "
                        "Settings → Account یک‌بار لاگین کن، بعد دوباره بفرست.")
            elif "not a bot" in low or "sign in" in low:
                hint = ("\n\n🔒 سایت لاگین می‌خواد. تو اپ TubeGrab → "
                        "Settings → Account لاگین کن و دوباره امتحان کن.")
            elif "private" in low or "unavailable" in low:
                hint = "\n\n🔒 پست خصوصی حذف شده یا در دسترس نیست."
            self.send(chat_id, f"❌ دانلود نشد:\n`{msg[:250]}`{hint}")
            return

        took = round(time.time() - started)
        path = Path(result["path"])
        size_mb = result["mb"]

        caption = (f"✅ {path.name}\n"
                   f"{size_mb} MB · {took}s")
        if result["compressed"]:
            caption += f"\n📉 از {result['original_mb']} MB فشرده شد"

        if path.stat().st_size > TELEGRAM_MAX:
            self.send(chat_id, caption +
                      "\n\n⚠️ هنوز بزرگ‌تر از سقف تلگرامه. "
                      "با `/size 40` دوباره امتحان کن.")
            return

        try:
            if settings["audio_only"] or path.suffix.lower() in (".mp3", ".m4a"):
                self.upload("sendAudio", {"chat_id": chat_id, "caption": caption},
                            "audio", path)
            elif path.suffix.lower() in (".mp4", ".mkv", ".webm", ".mov"):
                self.upload("sendVideo", {"chat_id": chat_id, "caption": caption,
                                          "supports_streaming": "true"},
                            "video", path)
            else:
                self.upload("sendDocument", {"chat_id": chat_id, "caption": caption},
                            "document", path)
            self.send(chat_id, "📤 فرستاده شد.")
        except urllib.error.HTTPError as exc:
            try:
                detail = exc.read().decode()[:200]
            except Exception:  # noqa: BLE001
                detail = f"HTTP {exc.code}"
            LOG.error("upload failed: %s", detail)
            self.send(chat_id, f"❌ آپلود نشد: `{detail}`")

    def run(self) -> None:
        LOG.info("TubeGrab bot starting")
        info = tgdl.engine_info()
        LOG.info("engine: %s", info)
        while True:
            try:
                for upd in self.updates():
                    msg = upd.get("message")
                    if msg:
                        try:
                            self.handle(msg)
                        except Exception:  # noqa: BLE001
                            LOG.exception("handler crashed")
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                # Transient network blip on the poll path — one short line.
                LOG.warning("poll loop transient network error: %s",
                            _short_exc(exc))
                time.sleep(3)
            except Exception:  # noqa: BLE001
                LOG.exception("poll loop error")
                time.sleep(3)


def main() -> int:
    log_setup()

    # Single-instance guard: two pollers on one token make the API answer 409
    # to both, so the bot looks dead even though it is running. Enforced
    # strictly: if the pid in bot.lock is alive (checked with procutil's
    # Win32 probe — never os.kill(pid, 0), which KILLS on Windows), exit 3.
    # A stale lock (dead pid) is cleared and this instance takes over.
    # Only the watchdog spawns the bot; run_bot.cmd must never taskkill it.
    lock_path = DATA_DIR / "bot.lock"
    pid = os.getpid()
    other = procutil.read_pid(lock_path)
    if other and other != pid and procutil.pid_alive(other):
        LOG.error("another bot instance (pid %s) is already polling — exiting", other)
        return 3
    if other and other != pid:
        LOG.info("clearing stale bot.lock (pid %s dead)", other)
    lock_path.write_text(str(pid), encoding="utf-8")
    atexit.register(lambda: lock_path.unlink(missing_ok=True))

    token = load_token()
    if not token:
        LOG.error("TELEGRAM_BOT_TOKEN missing — set it in the TubeGrab app: "
                  "Settings -> Telegram bot, or create a .env next to bot.py "
                  "with a TELEGRAM_BOT_TOKEN= line")
        return 1
    if not BOT_TOKEN_RE.match(token):
        LOG.warning("bot token looks malformed (expected <digits>:<35 chars>) "
                    "— check Settings -> Telegram bot")
    Bot(token).run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
