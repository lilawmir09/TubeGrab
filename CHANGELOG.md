## 1.2.2 - 2026-12-11

- Removed the in-app "Update downloader" button and its update code. TubeGrab no longer checks for or downloads updates from inside the app. New versions are published on the GitHub releases page (https://github.com/lilawmir09/TubeGrab/releases) — Settings > Engine now links there. The yt-dlp version display is unchanged.
- First public release: the repository and this release are now public.

## 1.2.1 - 2026-12-09

- The first navigation item is now "Home" with a home icon (was "Download"). The download functionality itself is unchanged — only the label and icon changed.

## 1.2.0 - 2026-12-09 (publish-ready)

- Telegram bot is now per-user: Settings → Telegram bot lets each user paste their own @BotFather token (and bot link). The token is stored only in that user's userData (`bot-config.json`), validated (digits + colon + 35 chars), and the app can Start/Stop the bot (needs Python 3.12+). The app works fully with no bot configured. bot.py also reads the token from the app config, env var, or a local .env, and keeps its log/lock/settings in %APPDATA%\TubeGrab\bot when installed under Program Files (read-only).
- Fixed: the PO-token helper server was never shipped in the installer (package.json omitted pot/), so YouTube's "confirm you're not a bot" helper never started in the installed app. It is now bundled as extraResources and resolved from resources/ first; the plugin dir and log path are fixed the same way.
- Fixed: bot `/size` accepted negative/huge values silently — now 0–500 MB only (0 = no compression).
- Fixed: tgdl probe on an empty playlist returned the playlist itself as a "video" — now a clean "playlist is empty" error.
- Fixed: a filename template containing `..` or an absolute path could write outside the download folder — now sanitised back to the default template.
- Removed personal paths from the shipped code (node/ffmpeg fallbacks) and from the docs; the stray `-J` cookie dump in the project root is excluded from the build.
- Known limitation (unchanged): YouTube still answers LOGIN_REQUIRED for some Shorts / videos without a login, even with the PO-token helper and cookies — a YouTube-side limit. Sign in once in Settings → Account.

## 1.1.8 - 2026-12-04

- Signed-in account identity is now shown under the Signed in badge: Settings > Account shows the account name (with handle, e.g. "Your Name • @handle") on one line and the email (e.g. your@email.com) below it, for whichever account signed in. The name + email are fetched from the logged-in Google session (myaccount.google.com) and the YouTube handle via yt-dlp, cached in auth.json so they show instantly on startup, and refreshed after each login. Instagram shows its name/@username the same way when signed in.
## 1.1.6 - 2026-12-04

- Sign-in now SHOWS the account as connected: Settings > Account lists YouTube / Instagram separately with a Connected badge and the login time, a green "YouTube: connected" line appears in the side rail on every view, and a toast says which site you just signed in to. The status also updates live while the login window is still open (before, it only refreshed when the window closed, so signing in appeared to do nothing).
- Login itself was already working: the YouTube cookies (SID/HSID/SSID/SAPISID/LOGIN_INFO) were being saved correctly â€” only the display was missing.
## 1.1.4 (restored 2026-12-03)

- Restored the v1.1.4 "Paper, Ink & Violet" design: warm paper #F6F4EF background, white #FFFFFF cards, warm ink #1B1917 rail/text, violet #5A45D6 primary buttons.
- The v1.1.5 dark navy theme (#061E29) is retired; its files are kept in design-backup-20261203-v115/ and its installer remains in dist/ but is superseded.
## 1.1.5 - 2026-12-03

- Dark is back: the white/paper "Paper, Ink & Violet" design (v1.1.4) is out. Deep navy #061E29 app background, #0E2E3D main cards, #123A4A secondary panels/inputs, deeper-navy #04161F side rail — zones visibly distinct, not one flat colour. Primary buttons / active nav #1D546D (hover #2A6A85), accents/progress/links #5F9598 (small accent text uses the lighter tint #8AB8BB for readability). Pale text #E8F0F2 on navy ~14.9:1, on cards ~12.3:1; #F3F4F4 only as text. Zero white/paper/violet surfaces (verified: 0 matches in the packaged files).
- App icon regenerated to match (dark #061E29 tile, #5F9598 download arrow).
- Design mockup (design/index.html) updated to match; screenshots in design/shots-v1115/ (all 6 views checked in headless Chrome, incl. error state).

﻿## 1.1.4 - 2026-12-03

- Full redesign with a new palette chosen for this release ("Paper, Ink & Violet"): warm paper #F6F4EF app background, white #FFFFFF cards, warm ink #1B1917 side rail and text, violet #5A45D6 primary buttons / active nav / progress (deep violet #2E2360 thumb gradient). Replaces the rejected teal palette #061E29 / #1D546D / #5F9598 / #F3F4F4 and the old red theme. Zones are visibly distinct: dark rail | paper main | white cards | violet actions. Contrast: ink on paper ~15.5:1, white on violet ~6.5:1, warm white on ink rail ~15:1.
- App icon regenerated to match (violet gradient tile, white download arrow).
- Design mockup (design/index.html) updated to match; screenshots in design/shots-v1114/ (all 5 views checked in headless Chrome).

## 1.1.3 - 2026-12-03

- Zero off-white: every off-white surface (cards, inputs, chips, text) replaced with muted teal #5F9598; dark #061E29 text on teal cards, muted-teal text on the navy background. No off-white left in the built app (verified: 0 matches in the packaged files).
- App icon regenerated with the same palette (navy tile, muted-teal arrow) - the old icon was still red with a white arrow.
- Design mockup (design/index.html) updated to match: old red/cyan glow removed.

# Changelog

## 1.1.2 â€” 2026-12-03

- Redesign (see `tubegrab-redesign-2026-12-03.md` and
  `tubegrab-redesign-v112-2026-12-03.md`): user palette #061E29 / #1D546D /
  #5F9598 / #F3F4F4 with visibly distinct zones, no red, larger type.
- yt-dlp updated 2026.10.26 â†’ **2026.11.23** (official GitHub release,
  SHA-256 verified). Fixes the `a.addOnDisposeCallback` JS-challenge
  warning (yt-dlp issue #18123); old binary kept as
  `bin\yt-dlp-2026.10.26.exe.bak` (+ copy in `D:\Backups\tubegrab\`).
- Compressor fixed in `tgdl.py` and `main.js` (mirrored): a ladder of up to
  4 progressively harsher passes â€” 240p, audio down to 32k mono, video
  bitrate down to 24k â€” keeps the smallest output and stops once it fits.
  Rick Astley (213 s, 20.03 MB) now compresses to **1.98 MB** at a 2 MB cap
  (was 5.11 MB) and audio-only to 1.63 MB; verified by Electron self-test
  (`fits: true`, exit 0).
- Honest size flags: new `fits_limit` reports the real final size against
  the requested cap, and `fits_telegram` is only true when the file fits
  both Telegram's 48 MB ceiling and the requested cap (it used to say
  `true` for a 5 MB file against a 2 MB cap).
- YouTube `LOGIN_REQUIRED` ("Sign in to confirm you're not a bot") still
  blocks Shorts `jNQXAC9IVRw` and Gangnam Style `9bZkp7q19f0` even with
  yt-dlp 2026.11.23 + PO-token server + user cookies â€” a YouTube-side
  limit, not a code bug. Publishing for YouTube still needs a logged-in
  session / fresh user cookies or another approach.

## 1.1.0 â€” 2026-12-03

- Removed the dead FastAPI backend (`api/` + `db/schema.sql`); the Electron app
  and the Telegram bot both drive yt-dlp directly, so the backend was unused.
- Fixed `run_bot.cmd`: the bot token is now read from the project `.env`
  (`TELEGRAM_BOT_TOKEN`). The old automation path no longer exists.
- Autostart no longer depends on external automation: new Windows Scheduled Task
  "TubeGrab Bot" (at logon, runs the watchdog hidden) plus
  `run_watchdog.vbs` in the Windows Startup folder. The old cron stays
  as a backup watchdog.
- Packaging: added electron-builder config (NSIS installer for Windows,
  `bin/` bundled as extra resources, `assets/icon.ico`) and `npm run dist`.
  Version bumped 1.0.0 â†’ 1.1.0.
- Cleaned up duplicates and junk: broken `pot\server.zip` (9 bytes),
  `pot\axios_extract`, the duplicate plugin copy `pot\yt_dlp_plugins`
  (live copy is `bin\yt-dlp-plugins2`, upstream source stays in
  `pot\bgutil-ytdlp-pot-provider-2.0.2\plugin`), empty `tgrab_*` temp
  folders, and the test file `test-downloads\Flickermood_small.mp4`.
- Publish-ready: added `.gitignore`, `.env.example`, `README.md`
  (Persian + English), MIT `LICENSE`, and this changelog. No secrets are
  committed â€” the bot token lives only in the local `.env`.

## 1.0.0 â€” 2026-11-23

- Initial release: Electron desktop app + Telegram bot + yt-dlp/ffmpeg engine
  with a local PO-token (bgutil) server for YouTube.


## 1.1.7 - Auth badge text fix: mojibake dash/bullet in the Connected line replaced with plain ASCII so it renders correctly.
