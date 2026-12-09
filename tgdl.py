#!/usr/bin/env python3
"""TubeGrab — download engine with optional size compression.

Wraps yt-dlp + ffmpeg. Every download can be re-encoded to hit a target size
so the result fits Telegram's ~50 MB upload ceiling.

CLI:
    python tgdl.py <url> [--max-mb 45] [--quality 720] [--audio-only]
                   [--outdir DIR] [--json]

Prints one JSON line on stdout when --json is given.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
BIN_DIR = APP_DIR / "bin"
if not BIN_DIR.exists():  # deployed next to the exe
    BIN_DIR = APP_DIR / "bin"


def _find(name: str) -> str | None:
    """Locate a bundled binary, then fall back to PATH.

    The published installer keeps yt-dlp/ffmpeg in resources/bin, one
    level above the bot folder (resources/bot), so check that too.
    """
    for cand in (BIN_DIR / f"{name}.exe", BIN_DIR / name,
                 APP_DIR.parent / "bin" / f"{name}.exe",
                 APP_DIR.parent / "bin" / name):
        if cand.exists():
            return str(cand)
    found = shutil.which(name)
    return found


YTDLP = _find("yt-dlp")
FFMPEG = _find("ffmpeg")
FFPROBE = _find("ffprobe")

# A running bgutil PO-token server removes YouTube's "confirm you're not a bot"
# wall. The app starts it on demand; this lets yt-dlp find it.
POT_PORT = 4416


SITE_MAP = (
    ("instagram.com", "Instagram"),
    ("youtube.com", "YouTube"),
    ("youtu.be", "YouTube"),
    ("tiktok.com", "TikTok"),
    ("twitter.com", "X"),
    ("x.com", "X"),
    ("facebook.com", "Facebook"),
    ("fb.watch", "Facebook"),
    ("vimeo.com", "Vimeo"),
    ("dailymotion.com", "Dailymotion"),
    ("dai.ly", "Dailymotion"),
    ("twitch.tv", "Twitch"),
    ("clips.twitch.tv", "Twitch"),
    ("kick.com", "Kick"),
    ("reddit.com", "Reddit"),
    ("redd.it", "Reddit"),
    ("soundcloud.com", "SoundCloud"),
    ("pinterest.", "Pinterest"),
    ("linkedin.com", "LinkedIn"),
    ("telegram.me", "Telegram"),
    ("t.me", "Telegram"),
    ("snapchat.com", "Snapchat"),
    ("tumblr.com", "Tumblr"),
    ("bilibili.com", "Bilibili"),
    ("nicovideo.jp", "Niconico"),
    ("aparat.com", "Aparat"),
    ("rumble.com", "Rumble"),
    ("odysee.com", "Odysee"),
    ("bitchute.com", "BitChute"),
    ("streamable.com", "Streamable"),
    ("imgur.com", "Imgur"),
    ("9gag.com", "9GAG"),
    ("giphy.com", "Giphy"),
    ("ted.com", "TED"),
    ("bbc.co.uk", "BBC"),
    ("cnn.com", "CNN"),
    ("spotify.com", "Spotify"),  # audio only — see bot.py help text
    ("bandcamp.com", "Bandcamp"),
    ("mixcloud.com", "Mixcloud"),
    ("archive.org", "Archive.org"),
    ("ok.ru", "Odnoklassniki"),
    ("vk.com", "VK"),
    ("weibo.com", "Weibo"),
    ("douyin.com", "Douyin"),
    ("khanacademy.org", "Khan Academy"),
    ("coursera.org", "Coursera"),
    ("udemy.com", "Udemy"),
    ("podcast", "Podcast"),
    ("anchor.fm", "Anchor"),
    ("radiojavan.com", "RadioJavan"),
    ("namava.ir", "Namava"),
    ("filmnet.ir", "FilmNet"),
    ("shad.ir", "Shad"),
    ("threads.net", "Threads"),
    ("bsky.app", "Bluesky"),
)


def site_of(url: str) -> str:
    """Human label for the source site, used in logs and the UI.

    Unknown URLs fall through to "Web" and are STILL attempted: download()
    and probe() pass them to yt-dlp's generic extractor, so there is no
    allow-list gate — an unlisted site just gets the generic label.
    """
    low = (url or "").lower()
    for key, label in SITE_MAP:
        if key in low:
            return label
    return "Web"


def is_instagram(url: str) -> bool:
    return site_of(url) == "Instagram"


class EngineMissing(RuntimeError):
    pass


def engine_info() -> dict:
    return {
        "ytdlp": YTDLP,
        "ffmpeg": FFMPEG,
        "ffprobe": FFPROBE,
        "ready": bool(YTDLP and FFMPEG),
    }


def _run(cmd: list[str], timeout: int) -> subprocess.CompletedProcess:
    """Run a subprocess decoding output as UTF-8 with replacement.

    yt-dlp writes UTF-8, but the Windows console code page is often cp1252,
    which makes the default decoder crash on smart quotes and emoji.
    """
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1")
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout,
                          encoding="utf-8", errors="replace", env=env)


def _default_cookies_file() -> str | None:
    """Cookies exported by the desktop app's sign-in window, if any exist."""
    appdata = os.environ.get("APPDATA") or ""
    if not appdata:
        return None
    p = Path(appdata) / "TubeGrab" / "cookies.txt"
    return str(p) if p.exists() else None


def _plugin_dirs() -> list[str]:
    """yt-dlp plugin directories.

    The layout must be `<dir>/<name>/yt_dlp_plugins/…` — a bare
    `<dir>/yt_dlp_plugins/…` is silently ignored and the PO-token provider
    never loads, which is why the YouTube bot-check kept firing.
    """
    out: list[str] = []
    for base in (BIN_DIR / "yt-dlp-plugins2", APP_DIR / "bin" / "yt-dlp-plugins2"):
        if base.exists() and str(base) not in out:
            out.append(str(base))
    return out


def _pot_alive(timeout: float = 1.5) -> bool:
    """True when the bgutil PO-token server answers on its port."""
    import socket

    try:
        with socket.create_connection(("127.0.0.1", POT_PORT), timeout=timeout):
            return True
    except OSError:
        return False


def _pot_args() -> list[str]:
    """yt-dlp flags that attach the local PO-token provider, when it is up."""
    if not _pot_alive():
        return []
    args = ["--extractor-args",
            f"youtubepot-bgutilhttp:base_url=http://127.0.0.1:{POT_PORT}"]
    dirs = _plugin_dirs()
    if dirs:
        args += ["--plugin-dirs", ";".join(dirs)]
    return args


def _cookie_candidates(explicit: str | None = None) -> list[list[str]]:
    """Cookie strategies to try, best first.

    Instagram/YouTube need a logged-in jar. Chrome 127+ encrypts its cookie
    DB with an app-bound key that yt-dlp cannot decrypt, so a browser that
    still works (Firefox, or a Chrome profile that is not locked) is tried
    before giving up.
    """
    tries: list[list[str]] = []
    cfile = explicit or _default_cookies_file()
    if cfile and Path(cfile).exists():
        tries.append(["--cookies", str(cfile)])
    for browser in ("firefox", "edge", "chrome"):
        tries.append(["--cookies-from-browser", browser])
    tries.append([])  # last resort: anonymous
    return tries


def probe(url: str, timeout: int = 90) -> dict:
    """Metadata only — no download. Raises on failure."""
    if not YTDLP:
        raise EngineMissing("yt-dlp binary not found")
    base = [YTDLP, "--no-playlist", "--no-warnings", "-J"]
    if site_of(url) in ("YouTube", "Instagram"):
        base += _pot_args()
    last = ""
    for cookies in _cookie_candidates():
        proc = _run(base + cookies + [url], timeout)
        if proc.returncode == 0:
            data = json.loads(proc.stdout)
            # A pasted link can resolve to a playlist / multi-video (channel,
            # model, search or playlist page). --no-playlist does not stop
            # that, so resolve to exactly one video: the first entry.
            if isinstance(data, dict) and data.get('_type') in ('playlist', 'multi_video'):
                entries = data.get('entries') or []
                if not entries:
                    raise RuntimeError("playlist is empty")
                data = entries[0]
            return {
                "title": data.get("title") or "video",
                "site": site_of(url),
                "duration": data.get("duration") or 0,
                "uploader": data.get("uploader") or "",
                "thumbnail": data.get("thumbnail") or "",
                "id": data.get("id") or "",
                "is_live": bool(data.get("is_live")),
                "formats": len(data.get("formats") or []),
            }
        last = _clean_error(proc.stderr, proc.stdout)
    raise RuntimeError(last or "probe failed")


def _clean_error(stderr: str, stdout: str = "") -> str:
    text = (stderr or "") + "\n" + (stdout or "")
    for line in reversed(text.splitlines()):
        line = line.strip()
        if line.startswith("ERROR:"):
            msg = line[len("ERROR:"):].strip()
            msg = re.sub(r"\[[a-z0-9_:.-]+\]\s*", "", msg, flags=re.I)
            return msg[:300]
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    return (lines[-1] if lines else "download failed")[:300]


def download(
    url: str,
    outdir: str | Path,
    *,
    max_mb: float | None = 45.0,
    max_height: int | None = 720,
    audio_only: bool = False,
    cookies_from: str | None = None,
    cookies_file: str | None = None,
    timeout: int = 1800,
) -> dict:
    """Download `url` into `outdir`, compressing to fit `max_mb` when needed."""
    info = engine_info()
    if not info["ready"]:
        raise EngineMissing("yt-dlp or ffmpeg missing")

    outdir = Path(outdir)
    outdir.mkdir(parents=True, exist_ok=True)
    tmpdir = Path(tempfile.mkdtemp(prefix="tgrab_", dir=str(outdir.parent)))

    tmpl = str(tmpdir / "%(title).90s.%(ext)s")
    cmd = [YTDLP, "--no-playlist", "--playlist-items", "1", "--newline", "--no-warnings",
           "-o", tmpl, "--restrict-filenames"]

    if audio_only:
        cmd += ["-x", "--audio-format", "mp3", "--audio-quality", "5"]
    else:
        # Prefer a stream pair we can remux cheaply; height cap keeps size sane.
        if max_height:
            sel = (f"bv*[height<={max_height}]+ba/b[height<={max_height}]"
                   f"/bv*+ba/b")
        else:
            sel = "bv*+ba/b"
        cmd += ["-f", sel, "--merge-output-format", "mp4"]

    if FFMPEG:
        cmd += ["--ffmpeg-location", str(Path(FFMPEG).parent)]

    # Logged-in posts (Instagram private accounts, age-gated YouTube) need a
    # browser cookie jar. Chrome 127+ has app-bound encryption that yt-dlp
    # cannot decrypt, so several browsers are tried in turn.
    cookie_opts = _cookie_candidates(cookies_file)
    if cookies_from:
        cookie_opts.insert(0, ["--cookies-from-browser", cookies_from])

    # YouTube bot-check: attach the local PO-token server and its plugin dir.
    if site_of(url) in ("YouTube", "Instagram"):
        cmd += _pot_args()

    last_err = ""
    src: Path | None = None
    for cook in cookie_opts:
        attempt = cmd + cook + [url]
        proc = _run(attempt, timeout)
        if proc.returncode == 0:
            files = [p for p in tmpdir.iterdir() if p.is_file()]
            if files:
                src = max(files, key=lambda p: p.stat().st_size)
                break
            last_err = "no output file produced"
        else:
            last_err = _clean_error(proc.stderr, proc.stdout)
        # A locked cookie DB or a bot wall is worth retrying differently; a
        # genuinely private post is not, so bail out on those.
        low = last_err.lower()
        if any(k in low for k in ("private", "unavailable", "not found",
                                  "removed", "no video")):
            break
        for leftover in tmpdir.iterdir():
            if leftover.is_file():
                leftover.unlink(missing_ok=True)

    if src is None:
        shutil.rmtree(tmpdir, ignore_errors=True)
        raise RuntimeError(last_err or "download failed")

    limit_bytes = int(max_mb * 1024 * 1024) if max_mb else None
    final = outdir / src.name
    if final.exists():
        final = outdir / f"{src.stem}-{os.urandom(2).hex()}{src.suffix}"
    shutil.move(str(src), str(final))
    shutil.rmtree(tmpdir, ignore_errors=True)

    original_bytes = final.stat().st_size
    compressed = False
    if limit_bytes and original_bytes > limit_bytes:
        if audio_only:
            small = compress_audio_to_size(final, limit_bytes)
        else:
            small = compress_to_size(final, limit_bytes)
        if small and small.stat().st_size < original_bytes:
            final.unlink(missing_ok=True)
            final = small
            compressed = True

    final_size = final.stat().st_size
    # Honest flags: fits_limit is about the cap the user asked for.
    # fits_telegram is only true when the file really fits BOTH Telegram's
    # 48 MB ceiling AND the requested cap (when one was set) — it used to
    # say true for a 5 MB file against a 2 MB cap, which was misleading.
    fits_limit = limit_bytes is None or final_size <= limit_bytes
    return {
        "path": str(final),
        "name": final.name,
        "site": site_of(url),
        "bytes": final_size,
        "mb": round(final_size / 1024 / 1024, 2),
        "original_mb": round(original_bytes / 1024 / 1024, 2),
        "compressed": compressed,
        "fits_limit": fits_limit,
        "fits_telegram": final_size <= 48 * 1024 * 1024 and fits_limit,
    }


def _duration_seconds(path: Path) -> float | None:
    if not FFPROBE:
        return None
    proc = subprocess.run(
        [FFPROBE, "-v", "error", "-show_entries", "format=duration",
         "-of", "default=nw=1:nk=1", str(path)],
        capture_output=True, text=True, timeout=120)
    try:
        return float(proc.stdout.strip())
    except (TypeError, ValueError):
        return None


def _video_height(path: Path) -> int | None:
    if not FFPROBE:
        return None
    proc = subprocess.run(
        [FFPROBE, "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=height",
         "-of", "default=nw=1:nk=1", str(path)],
        capture_output=True, text=True, timeout=120)
    try:
        h = int(proc.stdout.strip())
        return h if h > 0 else None
    except (TypeError, ValueError):
        return None


def _height_for(video_kbps: int) -> int:
    """Resolution that a bitrate budget can carry without blockiness."""
    if video_kbps < 150:
        return 240
    if video_kbps < 300:
        return 360
    if video_kbps < 400:
        return 480
    if video_kbps < 900:
        return 720
    return 1080


def _audio_for(total_kbps: float) -> tuple[int, int]:
    """(bitrate kbps, channels) sized to the total budget."""
    if total_kbps >= 250:
        return 96, 2
    if total_kbps >= 150:
        return 64, 2
    if total_kbps >= 100:
        return 48, 2
    return 32, 1


def _encode_once(src: Path, out: Path, *, video_kbps: int,
                 audio_kbps: int, channels: int, height: int) -> bool:
    cmd = [
        FFMPEG, "-y", "-i", str(src),
        "-vf", f"scale=-2:{height},format=yuv420p",
        "-c:v", "libx264", "-preset", "veryfast",
        "-b:v", f"{video_kbps}k", "-maxrate", f"{int(video_kbps * 1.3)}k",
        "-bufsize", f"{int(video_kbps * 2)}k",
        "-c:a", "aac", "-b:a", f"{audio_kbps}k", "-ac", str(channels),
        "-movflags", "+faststart", str(out),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=2400)
    return proc.returncode == 0 and out.exists() and out.stat().st_size > 0


def compress_to_size(src: Path, limit_bytes: int) -> Path | None:
    """Re-encode `src` to fit `limit_bytes`. Returns the new file or None.

    Walks a ladder of progressively harsher settings — lower resolution
    (down to 240p), lower audio bitrate (down to 32k mono), lower video
    bitrate — and keeps the smallest successful output. Stops early once
    an attempt fits. A very long video at a tiny cap may still overshoot
    even at the bottom of the ladder; then the smallest file is returned
    and the caller must report fits_limit=false (never claim it fits).
    """
    if not FFMPEG:
        return None
    duration = _duration_seconds(src)
    if not duration or duration <= 0:
        return None

    # Target ~92% of the ceiling so container overhead does not overshoot.
    total_kbps = limit_bytes * 0.92 * 8 / duration / 1000
    audio_kbps, channels = _audio_for(total_kbps)
    base_video = max(24, int(total_kbps - audio_kbps))
    src_height = _video_height(src)

    # (video-bitrate factor, audio kbps, channels, height)
    ladder = [
        (1.00, audio_kbps, channels, _height_for(base_video)),
        (0.70, min(audio_kbps, 64), channels,
         _height_for(int(base_video * 0.7))),
        (0.50, 48 if total_kbps >= 100 else 32,
         1 if total_kbps < 100 else 2, 360),
        (0.35, 32, 1, 240),
    ]
    suffixes = ("_small.mp4", "_smaller.mp4", "_smallest.mp4", "_tiny.mp4")
    best: Path | None = None
    best_size: int | None = None
    for i, (factor, a_kbps, ch, height) in enumerate(ladder):
        v_kbps = max(24, int(base_video * factor))
        if src_height:
            height = min(height, src_height)
        out = src.with_name(f"{src.stem}{suffixes[i]}")
        if not _encode_once(src, out, video_kbps=v_kbps,
                            audio_kbps=a_kbps, channels=ch, height=height):
            out.unlink(missing_ok=True)
            continue
        size = out.stat().st_size
        if best_size is None or size < best_size:
            if best is not None:
                best.unlink(missing_ok=True)
            best, best_size = out, size
        else:
            out.unlink(missing_ok=True)
        if best_size <= limit_bytes:
            break
    return best


def compress_audio_to_size(src: Path, limit_bytes: int) -> Path | None:
    """Re-encode an audio-only file (mp3) to fit `limit_bytes`."""
    if not FFMPEG:
        return None
    duration = _duration_seconds(src)
    if not duration or duration <= 0:
        return None
    total_kbps = limit_bytes * 0.92 * 8 / duration / 1000
    best: Path | None = None
    best_size: int | None = None
    for i, factor in enumerate((1.0, 0.7, 0.5)):
        bitrate = max(32, int(total_kbps * factor))
        suffix = ("_small.mp3", "_smaller.mp3", "_tiny.mp3")[i]
        out = src.with_name(f"{src.stem}{suffix}")
        cmd = [FFMPEG, "-y", "-i", str(src),
               "-c:a", "libmp3lame", "-b:a", f"{bitrate}k", str(out)]
        proc = subprocess.run(cmd, capture_output=True, text=True,
                              timeout=1200)
        if proc.returncode != 0 or not out.exists() \
                or out.stat().st_size == 0:
            out.unlink(missing_ok=True)
            continue
        size = out.stat().st_size
        if best_size is None or size < best_size:
            if best is not None:
                best.unlink(missing_ok=True)
            best, best_size = out, size
        else:
            out.unlink(missing_ok=True)
        if best_size <= limit_bytes:
            break
    return best


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="TubeGrab download engine")
    ap.add_argument("url")
    # Unified output dir (same as bot.py DOWNLOAD_DIR): ~/Downloads/TubeGrab.
    ap.add_argument("--outdir", default=str(Path.home() / "Downloads" / "TubeGrab"))
    ap.add_argument("--max-mb", type=float, default=45.0,
                    help="compress to fit this many MB (0 disables)")
    ap.add_argument("--quality", type=int, default=720,
                    help="max height, e.g. 480/720/1080 (0 = best)")
    ap.add_argument("--audio-only", action="store_true")
    ap.add_argument("--cookies-from", default=None,
                    help="browser name to read cookies from (chrome/firefox/edge)")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args(argv)

    max_mb = args.max_mb if args.max_mb and args.max_mb > 0 else None
    height = args.quality if args.quality and args.quality > 0 else None

    try:
        result = download(args.url, args.outdir, max_mb=max_mb,
                          max_height=height, audio_only=args.audio_only,
                          cookies_from=args.cookies_from)
    except EngineMissing as exc:
        print(json.dumps({"ok": False, "error": f"engine missing: {exc}"}))
        return 2
    except Exception as exc:  # noqa: BLE001 - surface to caller
        msg = str(exc)
        hint = ""
        low = msg.lower()
        if "sign in" in low or "not a bot" in low:
            hint = ("YouTube wants a verification challenge. Start the PO-token "
                    "server, or pass --cookies-from firefox.")
        elif "empty media response" in low or "login" in low:
            hint = ("This post needs a logged-in session. Send it with "
                    "cookies enabled (--cookies-from firefox).")
        elif "unavailable" in low or "private" in low:
            hint = "The post is private, region-locked or removed."
        print(json.dumps({"ok": False, "error": msg, "hint": hint}))
        return 1

    payload = {"ok": True, **result}
    print(json.dumps(payload))
    return 0


if __name__ == "__main__":
    sys.exit(main())