# TubeGrab

TubeGrab is a video downloader for Windows. Paste a link, pick a quality, and get the file — from the desktop app, or from your own Telegram bot.

It is powered by [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [ffmpeg](https://ffmpeg.org/), with a small local helper server that gets YouTube past its "confirm you're not a bot" checks.

## Features

- **Download from YouTube, Instagram, TikTok, X (Twitter), and hundreds of other sites** — anything yt-dlp supports, including Aparat, Namava, FilmNet, and RadioJavan.
- **Desktop app** (Electron): download queue, quality picker, download folder and size-cap settings, and a library view of finished downloads.
- **Telegram bot**: send a link to your own bot and receive the video or audio file right in the chat.
- **Quality selection**: pick the video quality before downloading (144p to 2160p), or download audio only (MP3).
- **Auto-shrink**: files bigger than the size cap (default 45 MB) are automatically compressed so they can be sent through Telegram.
- **Playlist handling**: if a link turns out to be a playlist, only the **first video** is downloaded. The app tells you it is a playlist instead of silently downloading the whole thing.
- **Sign in for private videos**: log in to YouTube or Instagram once in the app, and private Reels, posts, and age- or login-limited YouTube videos become downloadable too.
- **Pause and cancel**: stop a download mid-way from the queue.
- **Your accounts stay yours**: logins and bot tokens are stored only on your own computer. Nothing is uploaded anywhere.

## Install (Windows)

1. Go to the [Releases](../../releases) page and download `TubeGrab Setup 1.2.2.exe`.
2. Run it and follow the installer (Next → Install). A TubeGrab icon appears on your desktop.
3. Open TubeGrab. In **Settings**, choose your download folder and size cap.

> **Windows SmartScreen:** the installer is not code-signed yet, so Windows may say "Windows protected your PC". Click **More info**, then **Run anyway**. This is expected until a signed release ships.

## Updates

TubeGrab has **no in-app updater** — it never checks for or downloads a new version by itself. When a new version is released, it appears on the [Releases](../../releases) page; download the new installer from there and run it. That page is also where release notes live.

Python is **not** needed for the app itself. You only need **Python 3.12 or newer** if you want to run the Telegram bot (see below).

## How to use it

1. Copy the link of a video, Reel, Short, or post.
2. Paste it into TubeGrab and press **Download** (or press the paste button — the app can read the link from your clipboard).
3. Pick a quality when asked. The download appears in the queue with a progress bar.
4. When it finishes, find the file in the **Library** tab, or in your download folder (default: `Downloads\TubeGrab`).

Tips:

- A YouTube **Shorts** link works like any other video. Some Shorts need a login — see "Sign in" below.
- If you paste a **playlist or channel link**, only the first video is downloaded.
- Change the download folder or the size cap any time in **Settings**.

## Telegram bot setup (optional)

The app works fully without a bot — the bot is just a remote control. Every user creates **their own** bot; no token ships inside the app.

1. In Telegram, open [@BotFather](https://t.me/BotFather) and send `/newbot`. Answer its questions and copy the token it gives you (it looks like `123456789:AAE...`).
2. In TubeGrab, go to **Settings → Telegram bot**, paste the token, and press **Save bot**. The token is stored only on your computer, in the app's own settings file.
3. Press **Start bot**. The bot's link (like `t.me/YourBot`) fills in automatically.
4. Open your bot in Telegram and send it a video link. It replies with the file.

You need **Python 3.12+** installed for the bot to run (get it from [python.org](https://www.python.org/downloads/) and tick **Add python to PATH** during setup). **Stop bot** turns it off, **Remove bot** deletes the token from the app.

Bot commands:

| Command | What it does |
|---|---|
| `/q 480` / `/q 720` / `/q 1080` | Set the default download quality |
| `/size 50` | Set the size cap in MB (0 = no compression) |
| `/audio` | Audio-only mode (MP3) |
| `/cookies` | Show login status |
| `/status` | Show settings and engine health |

## Sign in (YouTube / Instagram)

Some videos only download when you are signed in — private Instagram Reels and posts, and some login-limited YouTube videos and Shorts.

1. In TubeGrab, go to **Settings → Account**.
2. Press **Sign in to YouTube** or **Sign in to Instagram**. A small window opens — sign in exactly like in a browser.
3. After signing in, your account name (and email or username) shows under that section, so you can see which account is connected.

Your password is never saved. Only the login cookies are kept, on your computer, so the app can download as you. Sign out any time from the same section.

## Troubleshooting / FAQ

**Windows says "Windows protected your PC" when I run the installer.**
That is SmartScreen reacting to the unsigned installer. Click **More info → Run anyway**. See the install section above.

**"Sign in to confirm you're not a bot" on a YouTube Short or video.**
This is a YouTube-side limit. Sign in once in **Settings → Account** and try again. A few Shorts still refuse without a login even then.

**The bot says it can't start.**
Make sure Python 3.12 or newer is installed and on your PATH (open a terminal and run `python --version`). Then check the token in **Settings → Telegram bot** — it must be the full token from @BotFather.

**Downloads go to the wrong folder.**
Change it in **Settings → Download folder**. Downloads already finished stay where they are.

**A big video came back smaller / lower quality than I picked.**
Files over the size cap are compressed automatically so Telegram can send them. Raise the cap in **Settings** (or `/size` in the bot) — 0 turns compression off.

**How do I update TubeGrab?**
TubeGrab does not update itself from inside the app. New versions are published on the [Releases](../../releases) page — download the latest `TubeGrab Setup x.y.z.exe` from there and run it over your existing install. Settings > Engine has a button that opens that page.

**Nothing downloads and the queue shows an error.**
Copy the exact error text — it usually says what went wrong (bad link, video removed, login needed). A bad or mistyped link gives a clear error instead of hanging.

## Build from source

You need [Node.js](https://nodejs.org/) 18+ and npm.

```cmd
npm install
npm start
```

To build the Windows installer, first put the engine binaries in place:

1. Download `yt-dlp.exe` from the [yt-dlp releases](https://github.com/yt-dlp/yt-dlp/releases) and `ffmpeg.exe` + `ffprobe.exe` from [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) into the `bin/` folder.
2. Install the PO-token helper's dependencies:
   ```cmd
   cd pot\bgutil-ytdlp-pot-provider-2.0.2\server
   npm install
   cd ..\..\..
   ```
3. Build:
   ```cmd
   npm run dist
   ```

The installer lands in `dist/` (`TubeGrab Setup 1.2.2.exe`).

## Security and privacy

- Your Telegram bot token lives only on your computer — in the app's settings file (`%APPDATA%\TubeGrab\bot-config.json`) or in a local `.env` file. It is never sent to the app's author or anyone else, and `.env` is gitignored.
- Login cookies (`cookies.txt`) are stored only on your computer and are gitignored too.
- TubeGrab downloads videos directly from the sites you ask for. It does not collect analytics or send your links anywhere.

## License

MIT — see [LICENSE](LICENSE).
