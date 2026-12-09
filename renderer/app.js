'use strict';
/* ============================================================
   TubeGrab — renderer logic
   Frontend: Emma Myers · Product Studio
   ============================================================ */
const tg = window.tubegrab;
const $ = (id) => document.getElementById(id);

const state = {
  view: 'downloader',
  video: null,
  selected: null,
  jobs: [],
  lib: [],
  settings: null,
  engine: null,
  busy: false,
  lastError: null
};

/* ---------------- helpers ---------------- */
const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const humanBytes = (bytes) => {
  if (!bytes && bytes !== 0) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, n = bytes;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n >= 100 || i === 0 ? n.toFixed(0) : n.toFixed(1)} ${u[i]}`;
};

const humanMb = (bytes) => {
  if (!bytes) return '—';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? (mb / 1024).toFixed(2) + ' GB' : mb.toFixed(1) + ' MB';
};

const fmtNum = (n) => {
  if (!n) return '—';
  if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B views';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M views';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K views';
  return n + ' views';
};

const fmtDate = (d) => {
  if (!d || d.length !== 8) return '—';
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return `${months[+d.slice(4,6) - 1]} ${+d.slice(6,8)}, ${d.slice(0,4)}`;
};

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast' + (kind ? ` toast--${kind}` : '');
  el.textContent = msg;
  $('toasts').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}


/* ---------------- site + auth helpers ---------------- */
const SITE_RULES = [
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

function guessSite(url) {
  const low = String(url || '').toLowerCase();
  for (const [k, label] of SITE_RULES) if (low.includes(k)) return label;
  return 'Web';
}

function renderSizeHint() {
  const s = state.settings || {};
  const limit = Number(s.maxSizeMb) || 0;
  const opt = state.selected;
  const el = $('sizeHint');
  if (!el) return;
  const parts = [];
  if (opt && opt.sizeBytes) {
    const fits = limit > 0 && opt.sizeBytes > limit * 1024 * 1024;
    parts.push(`About ${humanMb(opt.sizeBytes)} before shrinking.`);
    if (fits) parts.push(`Will be compressed to <b>${limit} MB</b> after download.`);
  } else if (limit > 0) {
    parts.push(`Files over <b>${limit} MB</b> get compressed automatically.`);
  } else {
    parts.push('Size limit is off — the original file is kept as-is.');
  }
  el.innerHTML = parts.join(' ');
}

async function refreshAuth() {
  if (!tg.auth) return;
  const st = await tg.auth.status();
  const fmtDate = (iso) => { try { return new Date(iso).toLocaleString(); } catch { return ''; } };
  const ytOn = !!(st.youtube && st.youtube.connected);
  const igOn = !!(st.instagram && st.instagram.connected);
  const names = [ytOn && 'YouTube', igOn && 'Instagram'].filter(Boolean).join(' + ');
  const when = st.updatedAt ? 'Connected ' + fmtDate(st.updatedAt) : '';
  const badge = $('authBadge');
  if (badge) badge.classList.toggle('hidden', !st.signedIn);
  const at = $('authTitle');
  if (at) at.textContent = st.signedIn ? names + ': Connected' : 'Not signed in';
  const as = $('authState');
  if (as) as.textContent = st.signedIn
    ? when + '  -  ' + st.count + ' cookies saved. Private Instagram posts and age-restricted videos should work now.'
    : 'Instagram blocks downloads without a login. Sign in once here and it keeps working.';
  const id = st.identity || {};
  const yt = id.youtube || {};
  const ig = id.instagram || {};
  const nameEl = $('authName');
  const emailEl = $('authEmail');
  const nameLabel = yt.name
    ? (yt.handle ? yt.name + ' \u2022 ' + yt.handle : yt.name)
    : (ig.name ? (ig.handle ? ig.name + ' \u2022 @' + ig.handle : ig.name) : '');
  if (nameEl) { nameEl.textContent = nameLabel; nameEl.classList.toggle('hidden', !nameLabel); }
  const emailLabel = yt.email || (ig.handle ? '@' + ig.handle : '');
  if (emailEl) { emailEl.textContent = emailLabel; emailEl.classList.toggle('hidden', !emailLabel); }
  const rail = $('railAuth');
  if (rail) {
    const bits = [];
    if (ytOn) bits.push('YouTube: connected' + (yt.name ? ' \u2022 ' + yt.name : ''));
    if (igOn) bits.push('Instagram: connected');
    rail.textContent = bits.length ? bits.join('   |   ') : 'Not signed in';
    rail.classList.toggle('railAuth--on', bits.length > 0);
  }
}

async function doSignIn(site) {
  toast(`Opening ${site} sign-in…`);
  await tg.auth.open(site || 'instagram');
}

document.querySelectorAll('[data-signin]').forEach((b) => {
  b.addEventListener('click', () => doSignIn(b.dataset.signin));
});
if ($('signOut')) {
  $('signOut').addEventListener('click', async () => {
    await tg.auth.clear();
    await refreshAuth();
    toast('Signed out — saved cookies removed.', 'ok');
  });
}
if ($('hintSignIn')) {
  $('hintSignIn').addEventListener('click', (e) => { e.preventDefault(); setView('settings'); });
}
if ($('errSignIn')) {
  $('errSignIn').addEventListener('click', () => doSignIn(guessSite($('urlInput').value).toLowerCase()));
}
let identityBusy = false;
async function refreshIdentity() {
  if (!tg.auth || !tg.auth.identity || identityBusy) return;
  identityBusy = true;
  try { await tg.auth.identity(); await refreshAuth(); } catch { /* keep cached identity */ }
  finally { identityBusy = false; }
}
if (tg.auth && tg.auth.onChanged) {
  tg.auth.onChanged((p) => { refreshAuth(); if (p && p.signedIn) { const sites = [p.youtube && p.youtube.connected && 'YouTube', p.instagram && p.instagram.connected && 'Instagram'].filter(Boolean).join(' + '); toast('Signed in to ' + (sites || 'a site') + '. Cookies saved.', 'ok'); refreshIdentity(); } });
}

/* ---------------- view switching ---------------- */
function setView(view) {
  state.view = view;
  for (const btn of document.querySelectorAll('.nav__item')) {
    const on = btn.dataset.view === view;
    if (on) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
  }
  for (const name of ['downloader', 'queue', 'library', 'settings']) {
    $(`view-${name}`).classList.toggle('hidden', name !== view);
  }
  if (view === 'library') refreshLibrary();
  if (view === 'settings') { renderEngine(); refreshAuth(); refreshBot(); }
}

$('nav').addEventListener('click', (e) => {
  const btn = e.target.closest('.nav__item');
  if (btn) setView(btn.dataset.view);
});

/* ---------------- engine pill ---------------- */
async function refreshEngine() {
  const info = await tg.engine.info();
  state.engine = info;
  const dot = $('engineDot'), txt = $('engineText');
  if (info.ready) {
    dot.className = 'dot';
    txt.textContent = `yt-dlp engine ready · v${info.ytDlpVersion}`;
  } else {
    dot.className = 'dot dot--err';
    txt.textContent = 'yt-dlp engine not found';
  }
  renderEngine();
  return info;
}

function renderEngine() {
  const i = state.engine; if (!i) return;
  $('engYtdlp').textContent = i.ytDlp || 'not found';
  $('engVer').textContent = i.ytDlpVersion || '—';
  $('engFfmpeg').textContent = i.ffmpeg || 'not found (MP4 merge / MP3 need it)';
  $('engDir').textContent = i.downloadDir || '—';
  $('storageDir').textContent = i.downloadDir || '—';
}

/* ---------------- states ---------------- */
function showState(which) {
  $('emptyState').classList.toggle('hidden', which !== 'empty');
  $('loadingState').classList.toggle('hidden', which !== 'loading');
  $('errorState').classList.toggle('hidden', which !== 'error');
  $('resultState').classList.toggle('hidden', which !== 'result');
}

function showError(title, body) {
  state.lastError = { title, body };
  $('errTitle').textContent = title;
  $('errBody').textContent = body;
  showState('error');
}

/* ---------------- fetch metadata ---------------- */
async function fetchVideo() {
  const url = $('urlInput').value.trim();
  if (!url) { toast('Paste a YouTube link first.', 'err'); return; }
  if (!/^https?:\/\//i.test(url)) { showError('That is not a link', 'Paste a full YouTube URL starting with https://'); return; }
  if (state.busy) return;

  state.busy = true;
  $('fetchBtn').disabled = true;
  showState('loading');

  try {
    const v = await tg.video.probe(url);
    state.video = v;
    state.selected = v.options[0] || null;
    renderResult();
    showState('result');
  } catch (err) {
    const msg = (err && err.message) ? err.message : 'Unknown error';
    showError("Couldn't fetch that video", msg.replace(/^ERROR:\s*/i, ''));
  } finally {
    state.busy = false;
    $('fetchBtn').disabled = false;
  }
}

$('fetchBtn').addEventListener('click', fetchVideo);
$('urlInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') fetchVideo(); });
$('retryFetch').addEventListener('click', fetchVideo);
$('errClose').addEventListener('click', () => showState(state.video ? 'result' : 'empty'));
$('openLinkBtn').addEventListener('click', () => {
  if (state.video && state.video.url) tg.shell.openExternal(state.video.url);
});

/* ---------------- result render ---------------- */
function renderResult() {
  const v = state.video; if (!v) return;

  $('resTitle').textContent = v.title;
  $('resChannel').textContent = v.channel;
  $('resViews').textContent = fmtNum(v.views);
  $('resDate').textContent = fmtDate(v.uploadDate);
  $('resTime').textContent = v.durationLabel || '0:00';
  $('resDuration').textContent = v.durationLabel || '—';
  $('resSite').textContent = v.site || guessSite(v.url || $('urlInput').value);
  $('resultNote').textContent = (v.playlistCount && v.playlistCount > 1)
    ? `Playlist with ${v.playlistCount} videos \u2014 downloading the first one only`
    : (v.id ? `ID ${v.id}` : 'Ready');
  renderSizeHint();

  const thumb = $('resThumb');
  const old = thumb.querySelector('img');
  if (old) old.remove();
  if (v.thumbnail) {
    const img = document.createElement('img');
    img.src = v.thumbnail;
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.remove());
    thumb.insertBefore(img, thumb.firstChild);
  }

  const picker = $('fmtPicker');
  picker.innerHTML = '';
  v.options.forEach((opt, idx) => {
    const el = document.createElement('label');
    el.className = 'fmt__opt';
    el.dataset.selected = String(idx === 0);
    el.innerHTML = `
      <span class="radio"></span>
      <span class="fmt__txt">
        <span class="fmt__k">${esc(opt.label)}</span>
        <span class="fmt__v">${esc(opt.sizeLabel || (opt.kind === 'mp3' ? '320 kbps · best audio' : 'size unknown'))}</span>
      </span>`;
    el.addEventListener('click', () => {
      state.selected = opt;
      for (const o of picker.children) o.dataset.selected = String(o === el);
      updateDownloadLabel();
      renderSizeHint();
      $('resBadge').textContent = opt.kind === 'mp3' ? 'AUDIO MP3' : `${opt.quality}p`;
    });
    picker.appendChild(el);
  });
  updateDownloadLabel();
  $('resBadge').textContent = state.selected && state.selected.kind === 'mp3'
    ? 'AUDIO MP3' : `${state.selected ? state.selected.quality : 1080}p`;
}

function updateDownloadLabel() {
  const s = state.selected;
  $('downloadBtnLabel').textContent = s
    ? (s.kind === 'mp3' ? 'Download MP3' : `Download MP4 ${s.quality}p`)
    : 'Download';
}

/* ---------------- enqueue ---------------- */
function jobPayload() {
  const v = state.video, s = state.selected;
  if (!v || !s) return null;
  return {
    url: v.url || $('urlInput').value.trim(),
    title: v.title,
    thumbnail: v.thumbnail,
    format: s.kind,
    quality: s.quality,
    label: s.label,
    duration: v.duration
  };
}

async function enqueue(goToQueue) {
  const payload = jobPayload();
  if (!payload) { toast('Fetch a video first.', 'err'); return; }
  const res = await tg.jobs.add(payload);
  if (!res.ok) { toast(res.error || 'Could not start the download.', 'err'); return; }
  toast(`Queued: ${payload.title.slice(0, 48)}`, 'ok');
  if (goToQueue) setView('queue');
}

$('downloadBtn').addEventListener('click', () => enqueue(true));
$('queueBtn').addEventListener('click', () => enqueue(false));

/* ---------------- queue ---------------- */
const STATUS = {
  queued:      { cls: 's-wait', text: 'Queued' },
  downloading: { cls: 's-dl',   text: 'Downloading' },
  converting:  { cls: 's-cnv',  text: 'Converting' },
  shrinking:   { cls: 's-cnv',  text: 'Shrinking size' },
  done:        { cls: 's-done', text: 'Done' },
  error:       { cls: 's-err',  text: 'Failed' },
  cancelled:   { cls: 's-wait', text: 'Cancelled' }
};

function renderJobs() {
  const list = $('queueList');
  const jobs = state.jobs;

  $('navQueueCount').textContent = String(jobs.filter(j => ['queued','downloading','converting','shrinking'].includes(j.status)).length);

  if (!jobs.length) {
    list.innerHTML = `
      <div class="empty" style="padding:var(--sp-8) 0">
        <div class="empty__art">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 6h16M4 12h16M4 18h10"/></svg>
        </div>
        <p>Queue is empty</p>
        <span>Fetch a video on the Downloader tab and hit Download.</span>
      </div>`;
    return;
  }

  list.innerHTML = jobs.map(j => {
    const st = STATUS[j.status] || STATUS.queued;
    const active = ['downloading', 'converting', 'shrinking'].includes(j.status);
    const pct = Math.max(0, Math.min(100, j.progress || 0));
    const meta = [
      j.label || (j.format === 'mp3' ? 'MP3' : `MP4 · ${j.quality}p`),
      j.sizeLabel || '',
      j.speed || '',
      j.eta ? `ETA ${j.eta}` : ''
    ].filter(Boolean).join('</span><span>');

    let body;
    if (active) {
      body = `<div class="progress">
          <div class="bar"><div class="bar__fill" style="width:${pct}%"></div></div>
          <div class="pct">${pct.toFixed(0)}%</div>
        </div>`;
    } else if (j.status === 'done') {
      const shrunk = j.originalSize && j.shrunkSize
        ? ` · shrunk ${humanMb(j.originalSize)} → ${humanMb(j.shrunkSize)}`
        : '';
      body = `<span class="qstate ${st.cls}">● ${st.text}${j.sizeLabel ? ' · ' + esc(j.sizeLabel) : ''}${shrunk}</span>`;
    } else if (j.status === 'error') {
      body = `<span class="qstate ${st.cls}">● ${esc((j.error || 'Failed').slice(0, 120))}</span>`;
    } else {
      body = `<span class="qstate ${st.cls}">● ${st.text}</span>`;
    }

    const actions = [];
    if (active) actions.push(`<button class="iconbtn" data-act="cancel" data-id="${j.id}" title="Pause / cancel"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg></button>`);
    if (j.status === 'error' || j.status === 'cancelled') actions.push(`<button class="iconbtn" data-act="retry" data-id="${j.id}" title="Retry"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/></svg></button>`);
    if (j.status === 'done' && j.path) actions.push(`<button class="iconbtn" data-act="reveal" data-path="${esc(j.path)}" title="Show in folder"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg></button>`);
    actions.push(`<button class="iconbtn iconbtn--danger" data-act="remove" data-id="${j.id}" title="Remove"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M18 6 6 18M6 6l12 12"/></svg></button>`);

    return `<div class="qrow">
      <div class="qthumb">${j.thumbnail ? `<img src="${esc(j.thumbnail)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()" />` : ''}</div>
      <div class="qbody">
        <h4 title="${esc(j.title)}">${esc(j.title)}</h4>
        <div class="qmeta"><span>${meta}</span></div>
        ${body}
      </div>
      <div class="qactions">${actions.join('')}</div>
    </div>`;
  }).join('');
}

$('queueList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  if (act === 'cancel') await tg.jobs.cancel(btn.dataset.id);
  if (act === 'retry')  await tg.jobs.retry(btn.dataset.id);
  if (act === 'remove') await tg.jobs.remove(btn.dataset.id);
  if (act === 'reveal') tg.shell.showItem(btn.dataset.path);
});

$('clearFinished').addEventListener('click', async () => {
  await tg.jobs.clearFinished();
  toast('Cleared finished jobs.', 'ok');
});

tg.jobs.onUpdate((jobs) => { state.jobs = jobs; renderJobs(); });

/* ---------------- disk usage (real, not a fake fixed %) ---------------- */
async function refreshDisk() {
  const bar = $('storageBar'), freeEl = $('storageFree');
  let disk = null;
  try {
    if (tg.library && tg.library.disk) disk = await tg.library.disk();
  } catch { disk = null; }
  if (!disk && state.engine && state.engine.disk) disk = state.engine.disk;
  if (!disk || !disk.total) {
    // No reliable disk info: hide the bar rather than show a fake number.
    if (bar) bar.style.width = '0%';
    if (freeEl) freeEl.textContent = 'Disk space unknown';
    return;
  }
  if (bar) {
    bar.style.width = `${Math.max(0, Math.min(100, disk.usedPct || 0))}%`;
    bar.title = `${humanBytes(disk.used)} used of ${humanBytes(disk.total)}`;
  }
  if (freeEl) freeEl.textContent = `${humanBytes(disk.free)} free of ${humanBytes(disk.total)}`;
}

/* ---------------- library ---------------- */
async function refreshLibrary() {
  state.lib = await tg.library.list();
  $('navLibCount').textContent = String(state.lib.length);
  $('storageCount').textContent = state.lib.length
    ? `${state.lib.length} file${state.lib.length === 1 ? '' : 's'}`
    : 'empty';
  await refreshDisk();

  const grid = $('libGrid');
  if (!state.lib.length) {
    grid.innerHTML = `
      <div class="tg-card st" style="grid-column:1/-1">
        <div class="st__label">Library — nothing yet</div>
        <div class="empty">
          <div class="empty__art">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
          </div>
          <p>No files downloaded yet</p>
          <span>Finished downloads show up here automatically.</span>
        </div>
      </div>`;
    return;
  }

  grid.innerHTML = state.lib.map(f => `
    <div class="tg-card lcard">
      <div class="lcard__art">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M8 5v14l11-7z"/></svg>
      </div>
      <div class="lcard__name" title="${esc(f.name)}">${esc(f.name)}</div>
      <div class="lcard__meta">${esc(f.sizeLabel)} · ${new Date(f.mtime).toLocaleDateString()}</div>
      <div class="lcard__acts">
        <button class="iconbtn" data-lib="play" data-path="${esc(f.path)}" title="Open"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 5v14l11-7z"/></svg></button>
        <button class="iconbtn" data-lib="reveal" data-path="${esc(f.path)}" title="Show in folder"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg></button>
        <button class="iconbtn iconbtn--danger" data-lib="del" data-path="${esc(f.path)}" title="Delete file"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg></button>
      </div>
    </div>`).join('');
}

$('libGrid').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-lib]');
  if (!btn) return;
  const p = btn.dataset.path;
  if (btn.dataset.lib === 'play') tg.shell.openPath(p);
  if (btn.dataset.lib === 'reveal') tg.shell.showItem(p);
  if (btn.dataset.lib === 'del') {
    const ok = await tg.library.remove(p);
    toast(ok ? 'File deleted.' : 'Could not delete that file.', ok ? 'ok' : 'err');
    refreshLibrary();
  }
});
$('openFolderBtn').addEventListener('click', () => tg.shell.openDir());

/* ---------------- settings ---------------- */
async function loadSettings() {
  const s = await tg.settings.get();
  state.settings = s;
  $('setDir').value = s.effectiveDir || s.downloadDir || '';
  $('setTmpl').value = s.filenameTemplate || '';
  $('setConc').value = String(s.concurrency || 2);
  $('setThumb').checked = !!s.embedThumbnail;
  // Size ceiling: 1–500 MB in the UI (0 = keep original is only a backend
  // sentinel; the live 0.4 MB value that shrank everything was a bad setting).
  const maxMb = Number(s.maxSizeMb);
  $('setMaxSize').value = String(Number.isFinite(maxMb) && maxMb >= 1 && maxMb <= 500 ? Math.round(maxMb) : 45);
  $('setKeepOriginal').checked = !!s.keepOriginal;
  if ($('setPotServer')) $('setPotServer').checked = s.potServer !== false;
  updateMaxSizeWarn();
}

function updateMaxSizeWarn() {
  const warn = $('setMaxSizeWarn');
  const input = $('setMaxSize');
  if (!warn || !input) return;
  const v = parseInt(input.value, 10);
  const bad = !Number.isFinite(v) || v < 1;
  warn.classList.toggle('hidden', !bad);
  if (bad) warn.textContent = 'Too small — anything under 1 MB would crush every video. Using 1 MB minimum (45 MB is the Telegram-friendly default).';
}

let saveTimer = null;
function saveSoon(patch) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const s = await tg.settings.set(patch);
    state.settings = s;
    $('engDir').textContent = s.effectiveDir;
    $('storageDir').textContent = s.effectiveDir;
  }, 300);
}

$('setDir').addEventListener('change', (e) => saveSoon({ downloadDir: e.target.value.trim() }));
$('setTmpl').addEventListener('change', (e) => saveSoon({ filenameTemplate: e.target.value.trim() }));
$('setConc').addEventListener('change', (e) => saveSoon({ concurrency: parseInt(e.target.value, 10) }));
$('setThumb').addEventListener('change', (e) => saveSoon({ embedThumbnail: e.target.checked }));
$('setMaxSize').addEventListener('input', () => updateMaxSizeWarn());
$('setMaxSize').addEventListener('change', (e) => {
  let v = parseInt(e.target.value, 10);
  if (!Number.isFinite(v) || v < 1) { v = 1; toast('Size limit must be at least 1 MB — set to 1 MB.', 'err'); }
  if (v > 500) { v = 500; toast('Size limit capped at 500 MB.', 'err'); }
  e.target.value = String(v);
  updateMaxSizeWarn();
  saveSoon({ maxSizeMb: v });
});
if ($('setPotServer')) {
  $('setPotServer').addEventListener('change', (e) => {
    saveSoon({ potServer: e.target.checked });
    toast(e.target.checked ? 'PO-token helper on — YouTube downloads will use it.' : 'PO-token helper off — YouTube may ask to confirm you are not a bot.', 'ok');
  });
}
$('setKeepOriginal').addEventListener('change', (e) => saveSoon({ keepOriginal: e.target.checked }));

$('browseDir').addEventListener('click', async () => {
  const dir = await tg.settings.pickDir();
  if (!dir) return;
  $('setDir').value = dir;
  const s = await tg.settings.set({ downloadDir: dir });
  state.settings = s;
  $('engDir').textContent = s.effectiveDir;
  $('storageDir').textContent = s.effectiveDir;
  toast('Download folder updated.', 'ok');
});

/* ---------------- telegram bot ---------------- */
async function refreshBot() {
  if (!tg.bot) return;
  const st = await tg.bot.get();
  const tokenEl = $('botToken'), linkEl = $('botLink'), statusEl = $('botStatus');
  const warn = $('botWarn');
  if (tokenEl) tokenEl.placeholder = st.configured ? ('Token saved (' + (st.tokenMasked || 'hidden') + ') — paste a new one to replace it') : '123456789:AAE...';
  if (linkEl && !document.activeElement.isSameNode?.(linkEl)) linkEl.value = st.link || '';
  if (statusEl) {
    statusEl.textContent = !st.configured
      ? 'No bot configured — the app works without one'
      : (st.running ? ('Running' + (st.username ? ' • @' + st.username : '')) : ('Saved' + (st.username ? ' • @' + st.username : '') + ' • not running'));
  }
  if (warn) {
    const show = !!st.configured && !st.running;
    warn.classList.toggle('hidden', !show);
    if (show) warn.textContent = 'Bot is saved but not running — press Start bot (needs Python 3.12+).';
  }
  const startBtn = $('botStart'), stopBtn = $('botStop');
  if (startBtn) startBtn.disabled = !st.configured;
  if (stopBtn) stopBtn.disabled = !st.configured && !st.running;
}

$('botSave').addEventListener('click', async () => {
  const res = await tg.bot.set({ token: $('botToken').value.trim(), link: $('botLink').value.trim() });
  if (!res.ok) { toast(res.error || 'Could not save the bot.', 'err'); return; }
  $('botToken').value = '';
  if (res.link) $('botLink').value = res.link;
  toast(res.username ? ('Bot saved: @' + res.username) : 'Bot saved.', 'ok');
  refreshBot();
});

$('botStart').addEventListener('click', async () => {
  toast('Starting bot…');
  const res = await tg.bot.start();
  if (!res.ok) { toast(res.error || 'Could not start the bot.', 'err'); return; }
  toast(res.alreadyRunning ? 'Bot is already running.' : 'Bot started — send it a link in Telegram.', 'ok');
  refreshBot();
});

$('botStop').addEventListener('click', async () => {
  await tg.bot.stop();
  toast('Bot stopped.', 'ok');
  refreshBot();
});

$('botRemove').addEventListener('click', async () => {
  await tg.bot.remove();
  $('botToken').value = '';
  $('botLink').value = '';
  toast('Bot removed — the app still works without it.', 'ok');
  refreshBot();
});

$('engineRefresh').addEventListener('click', async () => {
  await tg.engine.refresh();
  await refreshEngine();
  toast('Engine re-scanned.', 'ok');
});

$('engineUpdate').addEventListener('click', async () => {
  toast('Updating yt-dlp…');
  const res = await tg.engine.update();
  toast(res.ok ? 'yt-dlp updated.' : 'Update failed — try again.', res.ok ? 'ok' : 'err');
  await refreshEngine();
});

/* ---------------- boot ---------------- */
(async function boot() {
  try {
    await refreshEngine();
    await loadSettings();
    state.jobs = await tg.jobs.list();
    renderJobs();
    await refreshLibrary();
    await refreshAuth();
    refreshIdentity();
    showState('empty');
    $('urlInput').focus();
  } catch (err) {
    console.error('boot failed', err);
    showError('Startup problem', String(err && err.message || err));
  }
})();
