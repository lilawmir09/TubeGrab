/* Headless test stub: emulates the preload bridge so the renderer can be
   exercised in plain Chrome without Electron. Not shipped in the app UI path. */
(() => {
  const now = Date.now();
  const VIDEO = {
    id: 'dQw4w9WgXcQ',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: 'How to Build a YouTube Downloader in an Afternoon',
    channel: 'Dev Bytes',
    views: 2400000,
    uploadDate: '20260312',
    duration: 212,
    durationLabel: '03:32',
    thumbnail: '',
    heights: [2160, 1440, 1080, 720, 480, 360],
    options: [
      { quality: '2160', label: 'MP4 · 2160p', ext: 'mp4', kind: 'video', sizeLabel: '1.1 GB' },
      { quality: '1440', label: 'MP4 · 1440p', ext: 'mp4', kind: 'video', sizeLabel: '620 MB' },
      { quality: '1080', label: 'MP4 · 1080p', ext: 'mp4', kind: 'video', sizeLabel: '148 MB' },
      { quality: '720', label: 'MP4 · 720p', ext: 'mp4', kind: 'video', sizeLabel: '82 MB' },
      { quality: '480', label: 'MP4 · 480p', ext: 'mp4', kind: 'video', sizeLabel: '41 MB' },
      { quality: '360', label: 'MP4 · 360p', ext: 'mp4', kind: 'video', sizeLabel: '22 MB' },
      { quality: 'audio', label: 'MP3 · Audio only', ext: 'mp3', kind: 'mp3', sizeLabel: '320 kbps · ~8.4 MB' }
    ]
  };

  const jobs = [
    { id: 'j1', url: VIDEO.url, title: VIDEO.title, thumbnail: '', format: 'video', quality: '1080', label: 'MP4 · 1080p', status: 'downloading', progress: 68, speed: '2.1 MB/s', eta: '00:42', sizeLabel: '148 MB', path: '', error: '', duration: 212 },
    { id: 'j2', url: VIDEO.url, title: 'Lo-fi Beats to Code To — 3 Hour Mix', thumbnail: '', format: 'mp3', quality: 'audio', label: 'MP3 · 320 kbps', status: 'converting', progress: 92, speed: '', eta: '', sizeLabel: '8.4 MB', path: '', error: '', duration: 10800 },
    { id: 'j3', url: VIDEO.url, title: 'Private / age-restricted video', thumbnail: '', format: 'video', quality: '720', label: 'MP4 · 720p', status: 'error', progress: 0, speed: '', eta: '', sizeLabel: '', path: '', error: 'Sign-in required — retry with cookies', duration: 0 },
    { id: 'j4', url: VIDEO.url, title: 'Cached lecture — Intro to Compilers', thumbnail: '', format: 'video', quality: '1080', label: 'MP4 · 1080p', status: 'done', progress: 100, speed: '', eta: '', sizeLabel: '212 MB', path: 'C:/Users/ASUS/Videos/TubeGrab/lecture.mp4', error: '', duration: 3900 }
  ];

  const files = [
    { name: 'How to Build a YouTube Downloader in an Afternoon [dQw4w9WgXcQ].mp4', path: 'C:/Users/ASUS/Videos/TubeGrab/a.mp4', size: 155189248, sizeLabel: '148 MB', mtime: now - 3600000 },
    { name: 'Lo-fi Beats to Code To [xyz].mp3', path: 'C:/Users/ASUS/Videos/TubeGrab/b.mp3', size: 8808038, sizeLabel: '8.4 MB', mtime: now - 7200000 }
  ];

  const listeners = [];
  let live = jobs.slice();

  window.tubegrab = {
    appInfo: async () => engine(),
    engine: {
      info: async () => engine(),
      refresh: async () => engine(),
      update: async () => ({ ok: true, output: 'yt-dlp is up to date' })
    },
    settings: {
      get: async () => ({ downloadDir: 'C:/Users/ASUS/Videos/TubeGrab', effectiveDir: 'C:/Users/ASUS/Videos/TubeGrab', filenameTemplate: '%(title)s [%(id)s].%(ext)s', concurrency: 2, cookiesFromBrowser: '', embedThumbnail: false }),
      set: async (p) => Object.assign({ effectiveDir: 'C:/Users/ASUS/Videos/TubeGrab' }, p),
      pickDir: async () => 'C:/Users/ASUS/Videos/TubeGrab'
    },
    video: { probe: async () => VIDEO },
    jobs: {
      add: async () => ({ ok: true, id: 'jnew' }),
      list: async () => live,
      cancel: async () => true,
      retry: async () => true,
      remove: async () => true,
      clearFinished: async () => true,
      onUpdate: (cb) => { listeners.push(cb); return () => {}; }
    },
    library: { list: async () => files, remove: async () => true },
    shell: { openPath: async () => true, showItem: async () => true, openDir: async () => true, openExternal: async () => true },
    __test: {
      push: (next) => { live = next; listeners.forEach(cb => cb(live)); },
      video: VIDEO
    }
  };

  function engine() {
    return {
      ytDlp: 'C:/Users/ASUS/AppData/Roaming/Python/Python314/Scripts/yt-dlp.exe',
      ytDlpVersion: '2026.10.30',
      ffmpeg: 'C:/Users/ASUS/AppData/Local/hermes/tools/ffmpeg-9.0.1-win32-x64/bin/ffmpeg.exe',
      ffmpegOk: true,
      ready: true,
      downloadDir: 'C:/Users/ASUS/Videos/TubeGrab',
      platform: 'win32'
    };
  }
})();
