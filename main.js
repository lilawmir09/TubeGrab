'use strict';
/**
 * TubeGrab â€” Electron main process
 * Frontend: Emma Myers Â· Product Studio
 * Engine: yt-dlp + ffmpeg
 */
const { app, BrowserWindow, ipcMain, shell, dialog, session } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFileSync } = require('child_process');
const net = require('net');
const https = require('https');

const isWin = process.platform === 'win32';
const EXE = isWin ? '.exe' : '';

/* ------------------------------------------------------------------ *
 * Settings
 * ------------------------------------------------------------------ */
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');

const DEFAULT_SETTINGS = {
  downloadDir: '',
  concurrency: 2,
  filenameTemplate: '%(title)s [%(id)s].%(ext)s',
  cookiesFromBrowser: '',   // '', 'chrome', 'edge', 'firefox'
  embedThumbnail: false,
  downloadDirOverride: '',
  maxSizeMb: 45,            // shrink anything bigger than this (0 = keep original)
  keepOriginal: false,      // keep the big file next to the _small one
  // NOTE: the old `cookiesFrom` key was dead (only cookiesFromBrowser is used)
  // and is removed by readSettings()/writeSettings() migration below.
  potServer: true           // auto-start the PO-token helper for YouTube (see ensurePotServer)
};

/* Login cookies exported from the in-app sign-in window.
 * Chrome's v20 app-bound encryption makes yt-dlp's --cookies-from-browser fail
 * with "Failed to decrypt with DPAPI", and Instagram/YouTube both refuse
 * logged-out requests, so the app keeps its own cookie jar instead. */
const AUTH_PARTITION = 'persist:tubegrab-auth';
const COOKIE_FILE = () => path.join(app.getPath('userData'), 'cookies.txt');

const LOGIN_SITES = {
  instagram: { label: 'Instagram', url: 'https://www.instagram.com/accounts/login/' },
  youtube: { label: 'YouTube', url: 'https://accounts.google.com/ServiceLogin?service=youtube' }
};

/* ------------------------------------------------------------------ *
 * PO-token (bgutil) server â€” mirrors tgdl.py / ensure_pot.py.
 * YouTube's "confirm you're not a bot" wall needs a PO token; the local
 * bgutil server on 127.0.0.1:4416 mints them. The Electron app used to
 * ignore its own `potServer: true` setting entirely (dead key); now it
 * starts the server on app start and passes the same extractor args +
 * plugin dir tgdl.py uses, but only for YouTube/Instagram and only
 * when settings.potServer is true.
 * ------------------------------------------------------------------ */
const POT_PORT = 4416;
const POT_BASE_URL = `http://127.0.0.1:${POT_PORT}`;
// Resolve a shipped dir: installed app keeps it under resources/ (real
// files, not inside app.asar — Node cannot run a server from inside the
// archive), dev checkout keeps it under the project folder.
function resolveShippedDir(...segments) {
  const cands = [
    path.join(process.resourcesPath || '', ...segments),
    path.join(__dirname, ...segments)
  ];
  for (const c of cands) { try { if (fs.existsSync(c)) return c; } catch { /* ignore */ } }
  return cands[0];
}
const POT_SERVER_DIR = (() => {
  const cands = [
    path.join(process.resourcesPath || '', 'pot', 'server'),
    path.join(__dirname, 'pot', 'bgutil-ytdlp-pot-provider-2.0.2', 'server')
  ];
  for (const c of cands) { try { if (fs.existsSync(path.join(c, 'build', 'main.js'))) return c; } catch { /* ignore */ } }
  return cands[0];
})();
const POT_SERVER_ENTRY = path.join(POT_SERVER_DIR, 'build', 'main.js');
const POT_PLUGIN_DIR = resolveShippedDir('bin', 'yt-dlp-plugins2');
const POT_LOG = () => path.join(app.getPath('userData'), 'pot_server.log');

function findNode() {
  const candidates = [
    path.join('C:', 'Program Files', 'nodejs', 'node.exe'),
    path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'nodejs', 'node.exe')
  ];
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch { /* ignore */ } }
  return 'node'; // fall back to PATH
}

function potAlive(timeoutMs = 1500) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port: POT_PORT });
    const done = (ok) => { try { sock.destroy(); } catch { /* ignore */ } resolve(ok); };
    const t = setTimeout(() => done(false), timeoutMs);
    sock.once('connect', () => { clearTimeout(t); done(true); });
    sock.once('error', () => { clearTimeout(t); done(false); });
  });
}

/** Start the bgutil server detached if it is not already listening. */
async function ensurePotServer() {
  if (!readSettings().potServer) return { enabled: false, running: false };
  if (await potAlive()) return { enabled: true, running: true, alreadyRunning: true };
  if (!fs.existsSync(POT_SERVER_ENTRY)) {
    console.warn('[pot] server entry missing:', POT_SERVER_ENTRY);
    return { enabled: true, running: false, error: 'pot server entry missing' };
  }
  try {
    const logFd = fs.openSync(POT_LOG(), 'a');
    const child = spawn(findNode(), [POT_SERVER_ENTRY, '--port', String(POT_PORT)], {
      cwd: POT_SERVER_DIR, detached: true, windowsHide: true,
      stdio: ['ignore', logFd, logFd]
    });
    child.unref();
    return { enabled: true, running: false, started: true };
  } catch (e) {
    console.warn('[pot] failed to start server:', e && e.message);
    return { enabled: true, running: false, error: String(e && e.message || e) };
  }
}

/** yt-dlp flags for the PO-token provider, same layout as tgdl._pot_args(). */
async function potArgsFor(url) {
  if (!readSettings().potServer) return [];
  const site = siteOf(url || '');
  if (site !== 'YouTube' && site !== 'Instagram') return [];
  if (!(await potAlive())) return [];
  const args = ['--extractor-args', `youtubepot-bgutilhttp:base_url=${POT_BASE_URL}`];
  // Layout must be <dir>\<name>\yt_dlp_plugins\... â€” a bare yt_dlp_plugins
  // dir is silently ignored by yt-dlp (see tgdl.py _plugin_dirs()).
  if (fs.existsSync(POT_PLUGIN_DIR)) args.push('--plugin-dirs', POT_PLUGIN_DIR);
  return args;
}

function hasCookies() {
  try {
    // Count real cookie lines instead of using a byte threshold: a valid
    // one-cookie jar can be under the old 100-byte limit and was ignored.
    const raw = fs.readFileSync(COOKIE_FILE(), 'utf8');
    return raw.split(/\r?\n/).some((l) => l && !l.startsWith('#'));
  } catch { return false; }
}

/* Per-site sign-in state, derived from cookie NAMES only (never values).
 * YouTube is "connected" when a Google/YouTube auth cookie (SID/HSID/SSID/
 * SAPISID/LOGIN_INFO) is present; Instagram only when a real session cookie
 * (sessionid) is present â€” csrftoken/datr exist even when logged out, so
 * they must NOT count as signed in. `updatedAt` is the
 * cookies.txt write time = when the login was last saved. */
function authState() {
  const st = { signedIn: false, count: 0, updatedAt: null, identity: readIdentity(),
    youtube: { connected: false }, instagram: { connected: false } };
  try {
    const raw = fs.readFileSync(COOKIE_FILE(), 'utf8');
    const lines = raw.split(/\r?\n/).filter(l => l && !l.startsWith('#'));
    st.count = lines.length;
    st.updatedAt = fs.statSync(COOKIE_FILE()).mtime.toISOString();
    for (const l of lines) {
      const parts = l.split('\t');
      const domain = (parts[0] || '').toLowerCase();
      const name = parts[5] || '';
      if ((domain.includes('youtube.com') || domain.includes('google.com')) &&
          ['SID', 'HSID', 'SSID', 'SAPISID', 'APISID', '__Secure-1PSID', 'LOGIN_INFO'].includes(name)) {
        st.youtube.connected = true;
      }
      if (domain.includes('instagram.com') && name === 'sessionid') {
        st.instagram.connected = true;
      }
    }
    st.signedIn = st.youtube.connected || st.instagram.connected;
  } catch { /* no cookies file yet */ }
  return st;
}


/* Signed-in account identity (name + email), cached in auth.json.
 * Sources (cookie VALUES are only ever used in-memory to fetch the profile,
 * never logged or stored — only the display name / handle / email are kept):
 *  - Google account: https://myaccount.google.com/ with the auth-partition
 *    cookies (google.com is reachable even when youtube.com is being reset).
 *    The page carries the account email and the full name right before the
 *    Google avatar URL.
 *  - YouTube handle: yt-dlp --dump-single-json https://www.youtube.com/@me
 *    (yt-dlp reaches YouTube when plain HTTPS clients get reset here).
 *  - Instagram: i.instagram.com/api/v1/accounts/current_user/ (best effort).
 * Everything is best-effort: a failed fetch keeps the cached identity. */
const AUTH_IDENTITY_FILE = () => path.join(app.getPath('userData'), 'auth.json');

function readIdentity() {
  try { return JSON.parse(fs.readFileSync(AUTH_IDENTITY_FILE(), 'utf8')); }
  catch { return { youtube: {}, instagram: {} }; }
}

function writeIdentity(id) {
  try {
    fs.mkdirSync(path.dirname(AUTH_IDENTITY_FILE()), { recursive: true });
    fs.writeFileSync(AUTH_IDENTITY_FILE(), JSON.stringify(id, null, 2));
  } catch { /* ignore */ }
  return id;
}

function httpsGetText(url, headers, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        httpsGetText(res.headers.location, headers, timeoutMs).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) { reject(new Error('HTTP ' + res.statusCode)); return; }
      let data = '';
      res.on('data', (c) => { data += c; if (data.length > 4e6) req.destroy(); });
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => { req.destroy(new Error('timeout')); });
  });
}

/* Cookie header for one site only. Google rejects the jar with
 * CookieMismatch if youtube.com cookies are sent to a google.com host
 * (and vice versa), so each fetch gets exactly its own domain's cookies. */
async function authCookieHeader(domains) {
  const ses = session.fromPartition(AUTH_PARTITION);
  const list = await ses.cookies.get({});
  const keep = list.filter((c) => domains.some((d) => (c.domain || '').endsWith(d)));
  if (!keep.length) return '';
  return keep.map((c) => c.name + '=' + c.value).join('; ');
}

async function fetchGoogleIdentity(cookieHeader) {
  const html = await httpsGetText('https://myaccount.google.com/', {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
    'Accept-Language': 'en-US,en;q=0.9',
    'Cookie': cookieHeader
  });
  const emails = [...new Set([...html.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)].map((m) => m[0]))];
  const email = emails.find((e) => !/google\.com$/i.test(e)) || emails[0] || null;
  let name = null;
  const nm = html.match(/"([^"]{2,60})","https:\/\/lh3\.googleusercontent\.com\/ogw\//);
  if (nm) name = nm[1];
  return { name, email };
}

function fetchYoutubeHandle() {
  return new Promise((resolve) => {
    engineInfo(); // populates YTDLP
    if (!YTDLP || !hasCookies()) return resolve(null);
    const child = spawn(YTDLP, ['--cookies', COOKIE_FILE(), '--no-playlist',
      '--extractor-args', 'youtubetab:skip=authcheck',
      '--dump-single-json', '--skip-download', 'https://www.youtube.com/@me'],
      { windowsHide: true });
    let out = '';
    child.stdout.on('data', (c) => { out += c.toString(); });
    const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } resolve(null); }, 90000);
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        const d = JSON.parse(out);
        if (d && d.uploader_id) {
          resolve({ handle: String(d.uploader_id).replace(/^@/, ''), name: d.uploader || d.channel || null });
        } else resolve(null);
      } catch { resolve(null); }
    });
  });
}

async function fetchInstagramIdentity(cookieHeader) {
  const txt = await httpsGetText('https://i.instagram.com/api/v1/accounts/current_user/', {
    'User-Agent': 'Instagram 300.0.0.0.0',
    'Cookie': cookieHeader
  });
  const d = JSON.parse(txt);
  if (d && d.user) return { name: d.user.full_name || null, handle: d.user.username || null };
  return null;
}

let identityRefreshPromise = null;
async function refreshIdentity() {
  if (identityRefreshPromise) return identityRefreshPromise;
  identityRefreshPromise = (async () => {
    const cached = readIdentity();
    const out = { youtube: { ...(cached.youtube || {}) }, instagram: { ...(cached.instagram || {}) } };
    try {
      const st = authState();
      if (st.youtube.connected) {
        const gHeader = await authCookieHeader(['google.com']);
        if (gHeader) {
          const g = await fetchGoogleIdentity(gHeader).catch(() => null);
          if (g) {
            if (g.name) out.youtube.name = g.name;
            if (g.email) out.youtube.email = g.email;
          }
        }
        const h = await fetchYoutubeHandle().catch(() => null);
        if (h && h.handle) out.youtube.handle = h.handle;
        if (h && h.name && !out.youtube.name) out.youtube.name = h.name;
      }
      if (st.instagram.connected) {
        const igHeader = await authCookieHeader(['instagram.com']);
        if (igHeader) {
          const ig = await fetchInstagramIdentity(igHeader).catch(() => null);
          if (ig) {
            if (ig.name) out.instagram.name = ig.name;
            if (ig.handle) out.instagram.handle = ig.handle;
          }
        }
      }
    } catch { /* keep cached identity */ }
    out.updatedAt = new Date().toISOString();
    writeIdentity(out);
    return out;
  })();
  try { return await identityRefreshPromise; }
  finally { identityRefreshPromise = null; }
}

/** Dump the auth partition into Netscape format for yt-dlp --cookies. */
async function exportCookies() {
  const ses = session.fromPartition(AUTH_PARTITION);
  const list = await ses.cookies.get({});
  const keep = list.filter(c =>
    /(^|\.)(instagram\.com|youtube\.com|google\.com|googlevideo\.com|cdninstagram\.com|fbcdn\.net)$/.test(c.domain || '')
  );
  const lines = ['# Netscape HTTP Cookie File', '# written by TubeGrab', ''];
  for (const c of keep) {
    const domain = c.domain.startsWith('.') ? c.domain : '.' + c.domain;
    const expires = c.expirationDate ? Math.floor(c.expirationDate) : 0;
    lines.push([domain, 'TRUE', c.path || '/', c.secure ? 'TRUE' : 'FALSE',
      expires, c.name, c.value].join('\t'));
  }
  fs.mkdirSync(path.dirname(COOKIE_FILE()), { recursive: true });
  fs.writeFileSync(COOKIE_FILE(), lines.join('\n'));
  return { count: keep.length, file: COOKIE_FILE() };
}

// Output dir is unified with the Telegram bot (tgdl.py): ~/Downloads/TubeGrab.
// The Electron app used to default to ~/Videos/TubeGrab, which split files
// across two folders for no reason. Existing settings pointing at
// Videos\TubeGrab (or empty) are migrated to Downloads\TubeGrab below.
function downloadsTubeGrabDir() {
  try {
    const dl = app.getPath('downloads');
    if (dl) return path.join(dl, 'TubeGrab');
  } catch { /* ignore */ }
  return path.join(os.homedir(), 'Downloads', 'TubeGrab');
}

function isVideosTubeGrab(dir) {
  const n = String(dir || '').replace(/\//g, '\\').toLowerCase();
  return n.endsWith('\\videos\\tubegrab') || n.endsWith('/videos/tubegrab');
}

function readSettings() {
  let merged;
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8'));
    merged = { ...DEFAULT_SETTINGS, ...raw };
  } catch {
    merged = { ...DEFAULT_SETTINGS };
  }
  // Migration (2026-12-03): drop the dead `cookiesFrom` key (only
  // `cookiesFromBrowser` is ever used) and move Videos\TubeGrab -> Downloads\TubeGrab.
  delete merged.cookiesFrom;
  if (!merged.downloadDir || isVideosTubeGrab(merged.downloadDir)) {
    merged.downloadDir = downloadsTubeGrabDir();
  }
  return merged;
}

/** A filename template must stay a plain file name: reject absolute
 * paths and ".." so a bad setting cannot write outside the download dir. */
function cleanTemplate(t) {
  t = String(t || '').trim();
  if (!t) return DEFAULT_SETTINGS.filenameTemplate;
  if (t.includes('..') || path.isAbsolute(t) || /^[A-Za-z]:/.test(t)) {
    return DEFAULT_SETTINGS.filenameTemplate;
  }
  return t;
}

function writeSettings(next) {
  const merged = { ...readSettings(), ...next };
  merged.filenameTemplate = cleanTemplate(merged.filenameTemplate);
  delete merged.cookiesFrom;
  if (!merged.downloadDir || isVideosTubeGrab(merged.downloadDir)) {
    merged.downloadDir = downloadsTubeGrabDir();
  }
  fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true });
  fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(merged, null, 2));
  return merged;
}

function defaultDownloadDir() {
  return downloadsTubeGrabDir();
}

/** Effective download directory (settings override -> default). */
function downloadDir() {
  const s = readSettings();
  return s.downloadDirOverride || s.downloadDir || defaultDownloadDir();
}

/* ------------------------------------------------------------------ *
 * Binary discovery: yt-dlp + ffmpeg
 * ------------------------------------------------------------------ */
function which(cmd) {
  try {
    const out = execFileSync(isWin ? 'where' : 'which', [cmd], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']
    }).trim().split(/\r?\n/)[0];
    return out && fs.existsSync(out) ? out : '';
  } catch {
    return '';
  }
}

const YTDLP_CANDIDATES = [
  path.join(process.resourcesPath || '', 'bin', `yt-dlp${EXE}`),
  path.join(__dirname, 'bin', `yt-dlp${EXE}`),
  path.join(os.homedir(), 'AppData', 'Roaming', 'Python', 'Python314', 'Scripts', 'yt-dlp.exe'),
  path.join(os.homedir(), 'AppData', 'Roaming', 'Python', 'Python313', 'Scripts', 'yt-dlp.exe'),
  path.join(os.homedir(), 'AppData', 'Roaming', 'Python', 'Python312', 'Scripts', 'yt-dlp.exe'),
  path.join(os.homedir(), 'AppData', 'Roaming', 'Python', 'Python311', 'Scripts', 'yt-dlp.exe'),
  '/usr/local/bin/yt-dlp', '/opt/homebrew/bin/yt-dlp', '/usr/bin/yt-dlp'
];

const FFMPEG_CANDIDATES = [
  path.join(process.resourcesPath || '', 'bin', `ffmpeg${EXE}`),
  path.join(__dirname, 'bin', `ffmpeg${EXE}`),
  path.join('C:', 'Program Files', 'ffmpeg', 'bin', 'ffmpeg.exe'),
  '/usr/local/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg', '/usr/bin/ffmpeg'
];

const FFPROBE_CANDIDATES = [
  path.join(process.resourcesPath || '', 'bin', `ffprobe${EXE}`),
  path.join(__dirname, 'bin', `ffprobe${EXE}`),
  path.join('C:', 'Program Files', 'ffmpeg', 'bin', 'ffprobe.exe'),
  '/usr/local/bin/ffprobe', '/opt/homebrew/bin/ffprobe', '/usr/bin/ffprobe'
];

function findBinary(candidates, cmdName) {
  for (const c of candidates) {
    try { if (c && fs.existsSync(c)) return c; } catch { /* ignore */ }
  }
  return which(cmdName);
}

let YTDLP = '';
let FFMPEG = '';
let FFPROBE = '';

function engineInfo() {
  YTDLP = YTDLP || findBinary(YTDLP_CANDIDATES, 'yt-dlp');
  FFMPEG = FFMPEG || findBinary(FFMPEG_CANDIDATES, 'ffmpeg');
  FFPROBE = FFPROBE || findBinary(FFPROBE_CANDIDATES, 'ffprobe');

  let version = 'not found';
  if (YTDLP) {
    try {
      version = String(execFileSync(YTDLP, ['--version'], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000
      })).trim();
    } catch { version = 'unknown'; }
  }

  return {
    ytDlp: YTDLP,
    ytDlpVersion: version,
    ffmpeg: FFMPEG,
    ffmpegOk: !!FFMPEG,
    ready: !!YTDLP,
    downloadDir: downloadDir(),
    platform: process.platform,
    disk: diskInfo(),
    pot: { port: POT_PORT, baseUrl: POT_BASE_URL, enabled: !!readSettings().potServer }
  };
}

/** Real disk usage for the drive holding the download dir (replaces the
 * old fake fixed-width storage bar in the renderer). Uses Node's
 * fs.statfs when available; falls back to PowerShell on Windows. */
function diskInfo() {
  const dir = (() => { try { return downloadDir(); } catch { return os.homedir(); } })();
  // statfs needs an existing path; walk up to the nearest existing ancestor
  // (the download dir itself may not exist yet on first run).
  let probeDir = dir;
  for (let i = 0; i < 6 && probeDir && !fs.existsSync(probeDir); i++) {
    probeDir = path.dirname(probeDir);
  }
  if (!probeDir) probeDir = os.homedir();
  try {
    if (typeof fs.statfsSync === 'function') {
      const st = fs.statfsSync(probeDir);
      const total = st.bsize * st.blocks;
      const free = st.bsize * st.bfree;
      if (total > 0) {
        return { path: dir, total, free, used: total - free,
                 usedPct: Math.round(((total - free) / total) * 100) };
      }
    }
  } catch { /* fall through to PowerShell */ }
  if (isWin) {
    try {
      const drive = String(path.parse(path.resolve(dir)).root || 'C:').replace(/\\$/, '');
      const out = execFileSync('powershell', ['-NoProfile', '-Command',
        `(Get-PSDrive -Name '${drive.replace(/[^A-Za-z]/g, '')}' | Select-Object -ExpandProperty Free),` +
        `(Get-PSDrive -Name '${drive.replace(/[^A-Za-z]/g, '')}' | Select-Object -ExpandProperty Used)`],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).trim().split(/\r?\n/);
      const free = parseInt(out[0], 10), used = parseInt(out[1], 10);
      const total = free + used;
      if (Number.isFinite(total) && total > 0) {
        return { path: dir, total, free, used, usedPct: Math.round((used / total) * 100) };
      }
    } catch { /* ignore */ }
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Job queue
 * ------------------------------------------------------------------ */
/** @type {Array<Object>} */
const jobs = [];
let seq = 0;
let pumping = false;

function publicJobs() {
  return jobs.map(j => ({
    id: j.id, url: j.url, title: j.title, thumbnail: j.thumbnail,
    format: j.format, quality: j.quality, ext: j.ext, label: j.label,
    status: j.status, progress: j.progress, speed: j.speed, eta: j.eta,
    size: j.size, sizeLabel: j.sizeLabel, path: j.path, error: j.error,
    startedAt: j.startedAt, finishedAt: j.finishedAt, duration: j.duration,
    originalSize: j.originalSize, shrunkSize: j.shrunkSize, shrunkPath: j.shrunkPath
  }));
}

function emitJobs() {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('jobs:update', publicJobs());
  }
}

/* ------------------------------------------------------------------ *
 * Size shrinker: re-encode an oversized file to fit a MB ceiling.
 * Mirrors tgdl.py compress_to_size() so the app and the bot behave alike.
 * ------------------------------------------------------------------ */
function probeDuration(file) {
  if (!FFPROBE) return 0;
  try {
    const out = execFileSync(FFPROBE, [
      '-v', 'error', '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', file
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const d = parseFloat(out);
    return Number.isFinite(d) && d > 0 ? d : 0;
  } catch {
    return 0;
  }
}

function probeHeight(file) {
  if (!FFPROBE) return 0;
  try {
    const out = execFileSync(FFPROBE, [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=height',
      '-of', 'default=noprint_wrappers=1:nokey=1', file
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const h = parseInt(out, 10);
    return Number.isFinite(h) && h > 0 ? h : 0;
  } catch {
    return 0;
  }
}

/** Re-encode `src` so it fits `limitBytes`. Returns final path (or null).
 * Mirrors tgdl.py compress_to_size(): a ladder of progressively harsher
 * settings (down to 240p / 32k mono audio) that keeps the smallest
 * successful output and stops early once an attempt fits. A very long
 * video at a tiny cap may still overshoot; callers must check the final
 * size (the self-test reports fits:false) instead of assuming it fits. */
async function shrinkToSize(src, limitBytes, job) {
  if (!FFMPEG) return null;
  const duration = probeDuration(src);
  if (!duration) return null;

  // Aim at 92% of the ceiling so container overhead does not overshoot.
  const totalKbps = (limitBytes * 0.92 * 8) / duration / 1000;
  const audioFor = (total) => (total >= 250 ? [96, 2] : total >= 150 ? [64, 2] : total >= 100 ? [48, 2] : [32, 1]);
  const [baseAudioKbps, baseChannels] = audioFor(totalKbps);
  const baseVideoKbps = Math.max(24, Math.round(totalKbps - baseAudioKbps));
  const srcHeight = probeHeight(src);

  const heightFor = (kbps) => (kbps < 150 ? 240 : kbps < 300 ? 360 : kbps < 400 ? 480 : kbps < 900 ? 720 : 1080);
  // (video-bitrate factor, audio kbps, channels, height)
  const ladder = [
    [1.00, baseAudioKbps, baseChannels, heightFor(baseVideoKbps)],
    [0.70, Math.min(baseAudioKbps, 64), baseChannels, heightFor(Math.round(baseVideoKbps * 0.7))],
    [0.50, totalKbps >= 100 ? 48 : 32, totalKbps < 100 ? 1 : 2, 360],
    [0.35, 32, 1, 240]
  ];
  const suffixes = ['_small.mp4', '_smaller.mp4', '_smallest.mp4', '_tiny.mp4'];

  const attempt = (videoKbps, audioKbps, channels, height, outPath) => new Promise((resolve) => {
    const args = [
      '-y', '-i', src,
      '-vf', `scale=-2:${height},format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'veryfast',
      '-b:v', `${videoKbps}k`,
      '-maxrate', `${Math.round(videoKbps * 1.3)}k`,
      '-bufsize', `${videoKbps * 2}k`,
      '-c:a', 'aac', '-b:a', `${audioKbps}k`, '-ac', String(channels),
      '-movflags', '+faststart', outPath
    ];
    if (job) { job.status = 'shrinking'; job.progress = 0; emitJobs(); }

    const child = spawn(FFMPEG, args, { windowsHide: true });
    // Expose the encode process so the job can be cancelled mid-shrink.
    if (job) {
      job._child = child;
      job._cancel = () => { try { child.kill(); } catch { /* ignore */ } };
    }
    const release = () => { if (job) { job._child = null; job._cancel = null; } };
    let err = '';
    child.stderr.on('data', (c) => { err += c.toString(); });
    child.on('close', (code) => {
      release();
      let size = 0;
      try { size = fs.statSync(outPath).size; } catch { /* ignore */ }
      resolve({ ok: code === 0 && size > 0, outPath, size, err: err.slice(-300) });
    });
    child.on('error', () => { release(); resolve({ ok: false, outPath, size: 0, err: 'ffmpeg failed to start' }); });
  });

  const stem = path.basename(src, path.extname(src));
  const dir = path.dirname(src);
  let best = null;
  for (let i = 0; i < ladder.length; i++) {
    // Cancelled (or removed) mid-shrink: stop instead of walking the ladder.
    if (job && job.status === 'cancelled') break;
    const [factor, aKbps, ch, h] = ladder[i];
    const vKbps = Math.max(24, Math.round(baseVideoKbps * factor));
    const height = srcHeight ? Math.min(h, srcHeight) : h;
    const outPath = path.join(dir, `${stem}${suffixes[i]}`);
    const r = await attempt(vKbps, aKbps, ch, height, outPath);
    if (job && job.status === 'cancelled') { try { fs.unlinkSync(outPath); } catch { /* ignore */ } break; }
    if (!r.ok) { try { fs.unlinkSync(outPath); } catch { /* ignore */ } continue; }
    if (!best || r.size < best.size) {
      if (best) { try { fs.unlinkSync(best.outPath); } catch { /* ignore */ } }
      best = r;
    } else {
      try { fs.unlinkSync(outPath); } catch { /* ignore */ }
    }
    if (best.size <= limitBytes) break;
  }
  return best ? best.outPath : null;
}

function humanSize(bytes) {
  if (!bytes || bytes <= 0) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, n = bytes;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
}

/** Format selector for yt-dlp per requested quality. */
const SITES = [
  ['instagram.com', 'Instagram'],
  ['youtube.com', 'YouTube'],
  ['youtu.be', 'YouTube'],
  ['tiktok.com', 'TikTok'],
  ['twitter.com', 'X'],
  ['x.com', 'X'],
  ['facebook.com', 'Facebook'],
  ['fb.watch', 'Facebook'],
  ['vimeo.com', 'Vimeo'],
  ['dailymotion.com', 'Dailymotion'],
  ['dai.ly', 'Dailymotion'],
  ['twitch.tv', 'Twitch'],
  ['reddit.com', 'Reddit'],
  ['redd.it', 'Reddit'],
  ['soundcloud.com', 'SoundCloud'],
  ['pinterest.', 'Pinterest'],
  ['linkedin.com', 'LinkedIn'],
  ['t.me', 'Telegram'],
  ['bilibili.com', 'Bilibili'],
  ['aparat.com', 'Aparat'],
  ['archive.org', 'Archive.org'],
  ['ted.com', 'TED'],
  ['spotify.com', 'Spotify'],
  ['bandcamp.com', 'Bandcamp'],
  ['ok.ru', 'Odnoklassniki'],
  ['vk.com', 'VK'],
  ['radiojavan.com', 'RadioJavan'],
  ['namava.ir', 'Namava']
];

function siteOf(url) {
  const low = String(url || '').toLowerCase();
  for (const [key, label] of SITES) if (low.includes(key)) return label;
  return 'Web';
}

function buildFormatArgs(quality, kind) {
  if (kind === 'mp3') {
    return ['-x', '--audio-format', 'mp3', '--audio-quality', '0'];
  }
  const h = parseInt(quality, 10) || 1080;
  if (h >= 2160) {
    // Prefer AV1/VP9 when a 4K tier is wanted, fall back gracefully.
    return [
      '-f', `bv*[height<=${h}]+ba/b[height<=${h}]/bv*+ba/b`,
      '--merge-output-format', 'mp4', '--remux-video', 'mp4'
    ];
  }
  return [
    '-f', `bv*[ext=mp4][height<=${h}]+ba[ext=m4a]/b[ext=mp4][height<=${h}]/bv*[height<=${h}]+ba/b[height<=${h}]/best`,
    '--merge-output-format', 'mp4', '--remux-video', 'mp4'
  ];
}

function spawnYtDlp(args, onLine) {
  const child = spawn(YTDLP, args, { windowsHide: true });
  let buf = '';
  const handle = (chunk) => {
    buf += chunk.toString();
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      if (line.trim()) onLine(line);
    }
  };
  child.stdout.on('data', handle);
  child.stderr.on('data', handle);
  return child;
}

const RE_PROG = /^\[download\]\s+([\d.]+)%\s+of\s+~?\s*([\d.]+)(\w+)(?:\s+at\s+([\d.]+\w+\/s|Unknown\s+speed|N\/A))?(?:\s+ETA\s+([\d:]+))?/i;
const RE_DEST = /^\[download\]\s+Destination:\s+(.+)$/;
const RE_MERGE = /^\[Merger\]\s+Merging formats into\s+"(.+)"$/;
const RE_EXTRACT = /^\[ExtractAudio\]\s+Destination:\s+(.+)$/;
const RE_ALREADY = /^\[download\]\s+(.+)\s+has already been downloaded$/;

async function runJob(job) {
  const potArgs = await potArgsFor(job.url);
  return new Promise((resolve) => {
    job.status = 'downloading';
    job.startedAt = Date.now();
    emitJobs();

    const s = readSettings();
    if (s.filenameTemplate) job._tmpl = s.filenameTemplate;

    const args = [
      '--newline', '--no-color', '--no-playlist', '--playlist-items', '1', '--progress',
      '-o', path.join(downloadDir(), job._tmpl || DEFAULT_SETTINGS.filenameTemplate),
      '--paths', downloadDir(),
      ...buildFormatArgs(job.quality, job.format),
      ...potArgs
    ];
    if (FFMPEG) args.push('--ffmpeg-location', FFMPEG);
    // In-app sign-in cookies win; a browser jar is the fallback.
    if (hasCookies()) args.push('--cookies', COOKIE_FILE());
    else if (s.cookiesFromBrowser) args.push('--cookies-from-browser', s.cookiesFromBrowser);
    if (s.embedThumbnail) args.push('--embed-thumbnail');
    args.push('--', job.url);

    let lastDest = '';
    let finalPath = '';

    const child = spawnYtDlp(args, (line) => {
      const m = line.match(RE_PROG);
      if (m) {
        job.progress = parseFloat(m[1]);
        job.sizeLabel = `${m[2]} ${m[3]}`;
        if (m[4] && !/unknown|n\/a/i.test(m[4])) job.speed = m[4];
        if (m[5]) job.eta = m[5];
        if (job.format === 'mp3' && job.progress >= 100) job.status = 'converting';
        emitJobs();
        return;
      }
      const d = line.match(RE_DEST);
      if (d) { lastDest = d[1]; return; }
      const g = line.match(RE_MERGE);
      if (g) { finalPath = g[1]; return; }
      const e = line.match(RE_EXTRACT);
      if (e) { finalPath = e[1]; job.status = 'converting'; emitJobs(); return; }
      const a = line.match(RE_ALREADY);
      if (a) { finalPath = a[1]; return; }
      if (/^\[ExtractAudio\]|^\[Metadata\]|^\[EmbedThumbnail\]/.test(line)) {
        job.status = 'converting';
        emitJobs();
        return;
      }
      if (/^ERROR:/i.test(line)) {
        job._err = line.replace(/^ERROR:\s*/i, '').slice(0, 400);
      }
    });

    job._child = child;
    job._cancel = () => { try { child.kill(); } catch { /* ignore */ } };

    child.on('error', (err) => {
      job.status = 'error';
      job.error = err.message;
      job.finishedAt = Date.now();
      emitJobs();
      resolve();
    });

    child.on('close', async (code) => {
      job._child = null;
      if (job.status === 'cancelled') { job.finishedAt = Date.now(); emitJobs(); return resolve(); }

      if (code === 0) {
        const p = finalPath || lastDest;
        job.path = p;
        job.progress = 100;
        job.status = 'done';
        job.error = '';
        try { job.size = fs.statSync(p).size; } catch { /* ignore */ }

        // Shrink to the size ceiling when the file is bigger than allowed.
        const limitMb = Number(readSettings().maxSizeMb) || 0;
        const limitBytes = limitMb > 0 ? limitMb * 1024 * 1024 : 0;
        if (limitBytes && job.size > limitBytes && job.format !== 'mp3' && p) {
          job.originalSize = job.size;
          job.status = 'shrinking';
          emitJobs();
          const small = await shrinkToSize(p, limitBytes, job);
          if (job.status === 'cancelled') { job.finishedAt = Date.now(); emitJobs(); return resolve(); }
          if (small) {
            job.shrunkPath = small;
            job.shrunkSize = (() => { try { return fs.statSync(small).size; } catch { return 0; } })();
            if (!readSettings().keepOriginal) {
              try { fs.unlinkSync(p); } catch { /* ignore */ }
              job.path = small;
              job.size = job.shrunkSize;
            }
          }
          job.status = 'done';
          job.progress = 100;
        }
        job.finishedAt = Date.now();
      } else {
        job.status = 'error';
        job.error = job._err || translateError(job, code);
        job.finishedAt = Date.now();
      }
      emitJobs();
      resolve();
    });
  });
}

function translateError(job, code) {
  if (!YTDLP) return 'yt-dlp engine not found on this machine.';
  return `yt-dlp exited with code ${code}. The video may be private, age-restricted or region-locked.`;
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      const limit = Math.max(1, parseInt(readSettings().concurrency, 10) || 2);
      const running = jobs.filter(j => ['downloading', 'converting', 'shrinking'].includes(j.status));
      if (running.length >= limit) { await new Promise(r => setTimeout(r, 400)); continue; }
      const next = jobs.find(j => j.status === 'queued');
      if (!next) {
        if (jobs.some(j => ['downloading', 'converting', 'shrinking'].includes(j.status))) {
          await new Promise(r => setTimeout(r, 400));
          continue;
        }
        break;
      }
      runJob(next); // deliberately not awaited: lets concurrency > 1 work
      await new Promise(r => setTimeout(r, 250));
    }
  } finally {
    pumping = false;
    emitJobs();
  }
}

/* ------------------------------------------------------------------ *
 * IPC
 * ------------------------------------------------------------------ */
ipcMain.handle('app:info', () => {
  const info = engineInfo();
  return { ...info, version: app.getVersion() };
});

ipcMain.handle('settings:get', () => {
  const s = readSettings();
  return { ...s, downloadDir: s.downloadDir || defaultDownloadDir(), effectiveDir: downloadDir() };
});

ipcMain.handle('settings:set', (_e, patch) => {
  const s = writeSettings(patch || {});
  return { ...s, effectiveDir: downloadDir() };
});

/* Sign-in window: a real browser session the user logs into once. Cookies are
 * exported to cookies.txt and handed to yt-dlp on every run. */
let loginWin = null;

ipcMain.handle('auth:status', () => ({ ...authState(), file: COOKIE_FILE(), sites: LOGIN_SITES }));

ipcMain.handle('auth:identity', async () => {
  const id = await refreshIdentity();
  try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('auth:changed', authState()); } catch { /* ignore */ }
  return id;
});

ipcMain.handle('auth:open', async (_e, site) => {
  const target = LOGIN_SITES[site] || LOGIN_SITES.instagram;
  if (loginWin && !loginWin.isDestroyed()) { loginWin.focus(); return { ok: true }; }

  loginWin = new BrowserWindow({
    width: 520,
    height: 720,
    title: `Sign in to ${target.label}`,
    parent: mainWindow || undefined,
    autoHideMenuBar: true,
    webPreferences: { partition: AUTH_PARTITION, contextIsolation: true, nodeIntegration: false }
  });

  loginWin.loadURL(target.url);

  // Every navigation re-export, so closing the window right after login is safe.
  loginWin.webContents.on('did-navigate', async () => {
    try { await exportCookies(); } catch { /* ignore */ }
    try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('auth:changed', authState()); } catch { /* ignore */ }
  });
  loginWin.webContents.on('did-navigate-in-page', async () => {
    try { await exportCookies(); } catch { /* ignore */ }
  });

  loginWin.on('closed', async () => {
    loginWin = null;
    try {
      await exportCookies();
      await refreshIdentity();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('auth:changed', authState());
      }
    } catch { /* ignore */ }
  });

  return { ok: true };
});

ipcMain.handle('auth:clear', async () => {
  try { fs.unlinkSync(COOKIE_FILE()); } catch { /* ignore */ }
  try { fs.unlinkSync(AUTH_IDENTITY_FILE()); } catch { /* ignore */ }
  try { await session.fromPartition(AUTH_PARTITION).clearStorageData(); } catch { /* ignore */ }
  return { signedIn: false };
});

/* ------------------------------------------------------------------ *
 * Telegram bot (optional, per-user)
 * The user creates their own bot with @BotFather and pastes the token
 * here. It is stored ONLY in this user's userData (bot-config.json) —
 * never in the shipped code. bot.py reads it from there (or from the
 * env var / a .env next to bot.py in a dev checkout). With no token
 * configured the app works fully; the bot simply stays off.
 * ------------------------------------------------------------------ */
const BOT_CONFIG_FILE = () => path.join(app.getPath('userData'), 'bot-config.json');
const BOT_TOKEN_RE = /^\d{8,10}:[A-Za-z0-9_-]{35}$/;
const BOT_LINK_RE = /^(https?:\/\/)?(t\.me\/[A-Za-z0-9_]{5,}|@[A-Za-z0-9_]{5,})$/;

function readBotConfig() {
  try {
    const d = JSON.parse(fs.readFileSync(BOT_CONFIG_FILE(), 'utf8'));
    return {
      token: typeof d.token === 'string' ? d.token : '',
      username: typeof d.username === 'string' ? d.username : '',
      link: typeof d.link === 'string' ? d.link : ''
    };
  } catch { return { token: '', username: '', link: '' }; }
}

function writeBotConfig(cfg) {
  fs.mkdirSync(path.dirname(BOT_CONFIG_FILE()), { recursive: true });
  fs.writeFileSync(BOT_CONFIG_FILE(), JSON.stringify({
    token: cfg.token || '', username: cfg.username || '', link: cfg.link || ''
  }, null, 2));
  return readBotConfig();
}

function botConfigPublic(cfg) {
  // Never send the full token to the renderer: only the public bot id.
  const idPart = cfg.token ? cfg.token.split(':')[0] : '';
  return {
    configured: !!cfg.token,
    tokenMasked: cfg.token ? `${idPart}:••••••••` : '',
    username: cfg.username || '',
    link: cfg.link || (cfg.username ? `t.me/${cfg.username}` : '')
  };
}

/** Bot username via Telegram getMe (best-effort; token never logged). */
async function fetchBotUsername(token) {
  try {
    const txt = await httpsGetText(`https://api.telegram.org/bot${token}/getMe`,
      { 'User-Agent': 'TubeGrab' }, 15000);
    const d = JSON.parse(txt);
    if (d && d.ok && d.result && d.result.username) return d.result.username;
  } catch { /* offline or bad token: keep whatever was saved */ }
  return null;
}

/** Folder holding bot.py: resources/bot when installed, project root in dev. */
function botScriptDir() {
  const cands = [
    path.join(process.resourcesPath || '', 'bot'),
    __dirname
  ];
  for (const c of cands) { try { if (fs.existsSync(path.join(c, 'bot.py'))) return c; } catch { /* ignore */ } }
  return cands[0];
}

let botChild = null;

/** Is the bot polling right now? Checks the lock pid bot.py writes. */
function botRunning() {
  const locks = [
    path.join(app.getPath('userData'), 'bot', 'bot.lock'),
    path.join(botScriptDir(), 'bot.lock')
  ];
  for (const f of locks) {
    try {
      const pid = parseInt(fs.readFileSync(f, 'utf8').trim(), 10);
      if (pid > 0) { process.kill(pid, 0); return true; }
    } catch { /* no lock / dead pid */ }
  }
  return !!(botChild && !botChild.killed);
}

function findPython() {
  const cands = ['pythonw', 'python',
    path.join('C:', 'Program Files', 'Python314', 'pythonw.exe'),
    path.join('C:', 'Program Files', 'Python313', 'pythonw.exe')];
  for (const c of cands) {
    if (path.isAbsolute(c)) { try { if (fs.existsSync(c)) return c; } catch { /* ignore */ } }
    else if (which(c)) return c;
  }
  return '';
}

ipcMain.handle('bot:get', async () => {
  const cfg = readBotConfig();
  return { ...botConfigPublic(cfg), running: botRunning() };
});

ipcMain.handle('bot:set', async (_e, patch) => {
  const cfg = readBotConfig();
  const token = String((patch && patch.token) || '').trim();
  const link = String((patch && patch.link) || '').trim();
  if (token) {
    if (!BOT_TOKEN_RE.test(token)) {
      return { ok: false, error: 'That does not look like a BotFather token. It should be like 123456789:AAE... (digits, a colon, then 35 characters).' };
    }
    cfg.token = token;
  }
  if (link) {
    if (!BOT_LINK_RE.test(link)) {
      return { ok: false, error: 'Bot link should look like t.me/YourBot or @YourBot.' };
    }
    cfg.link = link.replace(/^https?:\/\//, '');
    cfg.username = cfg.link.replace(/^t\.me\//, '').replace(/^@/, '');
  }
  if (!cfg.token) return { ok: false, error: 'Paste your bot token first — make one with @BotFather in Telegram.' };
  // Fill in the username/link from Telegram so the user sees their bot.
  if (!cfg.username) {
    const name = await fetchBotUsername(cfg.token);
    if (name) { cfg.username = name; cfg.link = `t.me/${name}`; }
  }
  writeBotConfig(cfg);
  return { ok: true, ...botConfigPublic(cfg), running: botRunning() };
});

ipcMain.handle('bot:remove', async () => {
  try { if (botChild && !botChild.killed) botChild.kill(); } catch { /* ignore */ }
  botChild = null;
  try { fs.unlinkSync(BOT_CONFIG_FILE()); } catch { /* ignore */ }
  return { ok: true };
});

ipcMain.handle('bot:start', async () => {
  const cfg = readBotConfig();
  if (!cfg.token) return { ok: false, error: 'No bot token saved yet — paste one in the Token box and press Save bot.' };
  if (botRunning()) return { ok: true, alreadyRunning: true };
  const script = path.join(botScriptDir(), 'bot.py');
  if (!fs.existsSync(script)) return { ok: false, error: 'Bot files are missing from this install (bot.py not found). Reinstall TubeGrab.' };
  const py = findPython();
  if (!py) return { ok: false, error: 'Python 3.12+ is not installed. Install it from python.org (tick "Add python to PATH"), then press Start bot again.' };
  try {
    const env = { ...process.env, TELEGRAM_BOT_TOKEN: cfg.token, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
    botChild = spawn(py, [script], {
      cwd: botScriptDir(), detached: true, windowsHide: true,
      stdio: 'ignore', env
    });
    botChild.unref();
    // Give it a moment: a bad token or missing engine makes it exit fast.
    await new Promise(r => setTimeout(r, 2500));
    if (botRunning()) return { ok: true, pid: botChild.pid };
    return { ok: false, error: 'The bot started but stopped at once — the token may be wrong, or Python/yt-dlp is missing. Check the bot log in the app folder.' };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
});

ipcMain.handle('bot:stop', async () => {
  try { if (botChild && !botChild.killed) botChild.kill(); } catch { /* ignore */ }
  botChild = null;
  // Also stop a bot started by the watchdog / run_bot.cmd via its lock pid.
  for (const f of [path.join(app.getPath('userData'), 'bot', 'bot.lock'), path.join(botScriptDir(), 'bot.lock')]) {
    try {
      const pid = parseInt(fs.readFileSync(f, 'utf8').trim(), 10);
      if (pid > 0) { try { process.kill(pid); } catch { /* already gone */ } }
    } catch { /* ignore */ }
  }
  await new Promise(r => setTimeout(r, 800));
  return { ok: true, running: botRunning() };
});


ipcMain.handle('dialog:pickDir', async () => {
  const res = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('video:probe', async (_e, url) => {
  const info = engineInfo();
  if (!info.ready) throw new Error('yt-dlp engine not found. Install it or drop yt-dlp.exe into the app bin folder.');

  const potArgs = await potArgsFor(url);
  return new Promise((resolve, reject) => {
    const args = ['-J', '--no-playlist', '--no-warnings', '--no-color', ...potArgs];
    if (hasCookies()) args.push('--cookies', COOKIE_FILE());
    if (FFMPEG) args.push('--ffmpeg-location', FFMPEG);
    args.push('--', url);
    const child = spawnYtDlp(args, () => {});
    let out = '';
    child.stdout.on('data', c => { out += c.toString(); });
    let errOut = '';
    child.stderr.on('data', c => { errOut += c.toString(); });
    const timer = setTimeout(() => { try { child.kill(); } catch {} reject(new Error('Timed out while reading video metadata.')); }, 60000);

    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const msg = (errOut.match(/ERROR:\s*(.+)/) || [, ''])[1].trim();
        return reject(new Error(msg || 'Could not fetch that video.'));
      }
      let data;
      try { data = JSON.parse(out); } catch { return reject(new Error('yt-dlp returned unreadable metadata.')); }
      // A pasted link can resolve to a playlist / multi-video (channel page,
      // model page, search page, or a video the site returns as several
      // parts). --no-playlist does NOT stop that: it only applies when a URL
      // is both a video and a playlist. Without this, one pasted link could
      // download the whole page (this is how extra short clips appeared).
      // Resolve to exactly one video: the first entry. The UI shows the
      // playlist size so the user knows only the first is downloaded.
      let playlistCount = 0;
      if (data && (data._type === 'playlist' || data._type === 'multi_video') && Array.isArray(data.entries) && data.entries.length) {
        playlistCount = data.entries.length;
        data = data.entries[0];
      }
      const shaped = shapeVideo(data);
      shaped.playlistCount = playlistCount;
      shaped.isPlaylist = playlistCount > 0;
      resolve(shaped);
    });
  });
});

function shapeVideo(d) {
  const seen = new Map();
  for (const f of (d.formats || [])) {
    if (!f.height || !f.vcodec || f.vcodec === 'none') continue;
    const h = f.height;
    if (!seen.has(h)) {
      seen.set(h, {
        id: f.format_id,
        height: h,
        ext: f.ext || 'mp4',
        fps: f.fps || null,
        vcodec: f.vcodec,
        filesize: f.filesize || f.filesize_approx || null
      });
    }
  }
  const heights = [...seen.keys()].sort((a, b) => b - a).slice(0, 8);

  const pick = (h) => {
    const f = seen.get(h);
    const est = f && f.filesize ? humanSize(f.filesize) : '';
    return {
      quality: String(h), label: `MP4 Â· ${h}p`, ext: 'mp4', kind: 'video',
      sizeLabel: est, sizeBytes: (f && f.filesize) || null
    };
  };

  const options = [];
  for (const h of heights) {
    if ([2160, 1440, 1080, 720, 480, 360].includes(h) || heights.length <= 6) options.push(pick(h));
  }
  if (!options.length) options.push({ quality: '1080', label: 'MP4 Â· 1080p', ext: 'mp4', kind: 'video', sizeLabel: '' });

  // Instagram reels only expose a single short vertical stream, so one option is right.
  if (siteOf(d.webpage_url || '') !== 'Instagram') {
    options.push({ quality: 'audio', label: 'MP3 Â· Audio only', ext: 'mp3', kind: 'mp3', sizeLabel: 'best available' });
  }

  const dur = d.duration || 0;
  const mm = String(Math.floor(dur / 60)).padStart(2, '0');
  const ss = String(Math.floor(dur % 60)).padStart(2, '0');

  return {
    id: d.id,
    url: d.webpage_url || d.original_url || '',
    site: siteOf(d.webpage_url || d.original_url || ''),
    title: d.title || 'Untitled',
    channel: d.uploader || d.channel || 'Unknown channel',
    views: d.view_count || 0,
    uploadDate: d.upload_date || '',
    duration: dur,
    durationLabel: dur >= 3600
      ? `${Math.floor(dur / 3600)}:${String(Math.floor((dur % 3600) / 60)).padStart(2, '0')}:${ss}`
      : `${mm}:${ss}`,
    thumbnail: d.thumbnail || '',
    heights,
    options
  };
}

ipcMain.handle('job:add', (_e, payload) => {
  const info = engineInfo();
  if (!info.ready) return { ok: false, error: 'yt-dlp engine not found.' };
  fs.mkdirSync(downloadDir(), { recursive: true });

  const job = {
    id: `job_${Date.now().toString(36)}_${++seq}`,
    url: payload.url,
    title: payload.title || payload.url,
    thumbnail: payload.thumbnail || '',
    format: payload.format === 'mp3' ? 'mp3' : 'video',
    quality: payload.quality || '1080',
    ext: payload.format === 'mp3' ? 'mp3' : 'mp4',
    label: payload.label || '',
    duration: payload.duration || 0,
    status: 'queued',
    progress: 0, speed: '', eta: '', size: 0, sizeLabel: '',
    path: '', error: '', tmpl: ''
  };
  jobs.push(job);
  emitJobs();
  pump();
  return { ok: true, id: job.id };
});

ipcMain.handle('job:cancel', (_e, id) => {
  const j = jobs.find(x => x.id === id);
  if (!j) return false;
  if (j.status === 'queued') { j.status = 'cancelled'; j.finishedAt = Date.now(); }
  else if (j.status === 'downloading' || j.status === 'converting' || j.status === 'shrinking') {
    j.status = 'cancelled';
    if (j._cancel) j._cancel();
  }
  emitJobs();
  return true;
});

ipcMain.handle('job:retry', (_e, id) => {
  const j = jobs.find(x => x.id === id);
  if (!j) return false;
  j.status = 'queued'; j.progress = 0; j.error = ''; j.speed = ''; j.eta = '';
  emitJobs(); pump();
  return true;
});

ipcMain.handle('job:remove', (_e, id) => {
  const i = jobs.findIndex(x => x.id === id);
  if (i < 0) return false;
  if (['downloading', 'converting', 'shrinking'].includes(jobs[i].status)) jobs[i].status = 'cancelled';
  if (jobs[i]._cancel) jobs[i]._cancel();
  jobs.splice(i, 1);
  emitJobs();
  return true;
});

ipcMain.handle('job:clearFinished', () => {
  for (let i = jobs.length - 1; i >= 0; i--) {
    if (['done', 'error', 'cancelled'].includes(jobs[i].status)) jobs.splice(i, 1);
  }
  emitJobs();
  return true;
});

ipcMain.handle('job:list', () => publicJobs());

ipcMain.handle('lib:list', () => {
  const dir = downloadDir();
  try {
    fs.mkdirSync(dir, { recursive: true });
    return fs.readdirSync(dir)
      .filter(f => /\.(mp4|mkv|webm|mp3|m4a|opus)$/i.test(f))
      .map(f => {
        const full = path.join(dir, f);
        const st = fs.statSync(full);
        return { name: f, path: full, size: st.size, sizeLabel: humanSize(st.size), mtime: st.mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch {
    return [];
  }
});

ipcMain.handle('lib:disk', () => diskInfo());

ipcMain.handle('lib:delete', (_e, filePath) => {
  try {
    // Separator-aware boundary: a sibling dir that merely shares the prefix
    // (e.g. Downloads\TubeGrab2 next to Downloads\TubeGrab) must not pass.
    const base = path.resolve(downloadDir());
    const target = path.resolve(filePath);
    if (!target.startsWith(base + path.sep)) return false;
    fs.unlinkSync(target);
    return true;
  } catch { return false; }
});

ipcMain.handle('shell:openPath', (_e, p) => { if (p) shell.openPath(p); return true; });
ipcMain.handle('shell:showItem', (_e, p) => { if (p) shell.showItemInFolder(p); return true; });
ipcMain.handle('shell:openDir', (_e, p) => { shell.openPath(p || downloadDir()); return true; });
ipcMain.handle('shell:openExternal', (_e, url) => {
  if (/^https?:/i.test(url)) shell.openExternal(url);
  return true;
});

ipcMain.handle('engine:refresh', () => { YTDLP = ''; return engineInfo(); });
ipcMain.handle('engine:update', () => new Promise((resolve) => {
  const info = engineInfo();
  if (!info.ready) return resolve({ ok: false, error: 'yt-dlp not found.' });
  const child = spawnYtDlp(['-U'], () => {});
  let out = '';
  child.stdout.on('data', c => { out += c.toString(); });
  child.on('close', (code) => resolve({ ok: code === 0, output: out.slice(0, 500) }));
}));

/* ------------------------------------------------------------------ *
 * Window
 * ------------------------------------------------------------------ */
let mainWindow = null;

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 620,
    show: false,
    backgroundColor: '#F6F4EF',
    autoHideMenuBar: true,
    title: 'TubeGrab',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow = win;
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  return win;
}

/* Headless self-test: `electron . --selftest <file> <mb>` shrinks an existing
 * file through the exact same engine the UI uses, then exits with a report. */
async function runSelfTest() {
  const idx = process.argv.indexOf('--selftest');
  const src = process.argv[idx + 1];
  const mb = parseFloat(process.argv[idx + 2] || '0');
  const fail = (error) => {
    process.stdout.write(JSON.stringify({ ok: false, error }) + '\n');
    app.exit(2);
  };
  if (!src || !fs.existsSync(src)) return fail('self-test source file not found: ' + String(src));
  if (!Number.isFinite(mb) || mb <= 0) return fail('self-test MB limit must be a positive number');
  engineInfo();
  const before = fs.statSync(src).size;
  const out = await shrinkToSize(src, mb * 1024 * 1024, null);
  const after = out ? fs.statSync(out).size : 0;
  process.stdout.write(JSON.stringify({
    ok: !!out, src, out,
    beforeMb: +(before / 1048576).toFixed(2),
    afterMb: +(after / 1048576).toFixed(2),
    limitMb: mb,
    fits: after > 0 && after <= mb * 1048576,
    ffmpeg: FFMPEG, ffprobe: FFPROBE
  }) + '\n');
  app.exit(out ? 0 : 1);
}

app.whenReady().then(async () => {
  if (process.argv.includes('--selftest')) return runSelfTest();
  engineInfo();
  // Start the PO-token helper (if enabled) so YouTube probe/download
  // in this session can use it, exactly like tgdl.py / ensure_pot.py.
  try { await ensurePotServer(); } catch { /* pot is best-effort; downloads still work without it */ }
  fs.mkdirSync(downloadDir(), { recursive: true });
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  for (const j of jobs) { if (j._cancel) j._cancel(); }
  if (process.platform !== 'darwin') app.quit();
});
