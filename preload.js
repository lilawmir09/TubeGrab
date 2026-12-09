'use strict';
/** TubeGrab — preload bridge (contextIsolation-safe) */
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('tubegrab', {
  appInfo: () => invoke('app:info'),
  engine: {
    info: () => invoke('app:info'),
    refresh: () => invoke('engine:refresh'),
    update: () => invoke('engine:update')
  },
  settings: {
    get: () => invoke('settings:get'),
    set: (patch) => invoke('settings:set', patch),
    pickDir: () => invoke('dialog:pickDir')
  },
  video: {
    probe: (url) => invoke('video:probe', url)
  },
  auth: {
    status: () => invoke('auth:status'),
    identity: () => invoke('auth:identity'),
    open: (site) => invoke('auth:open', site),
    clear: () => invoke('auth:clear'),
    onChanged: (cb) => {
      const handler = (_e, p) => cb(p);
      ipcRenderer.on('auth:changed', handler);
      return () => ipcRenderer.removeListener('auth:changed', handler);
    }
  },
  bot: {
    get: () => invoke('bot:get'),
    set: (patch) => invoke('bot:set', patch),
    remove: () => invoke('bot:remove'),
    start: () => invoke('bot:start'),
    stop: () => invoke('bot:stop')
  },
  jobs: {
    add: (payload) => invoke('job:add', payload),
    list: () => invoke('job:list'),
    cancel: (id) => invoke('job:cancel', id),
    retry: (id) => invoke('job:retry', id),
    remove: (id) => invoke('job:remove', id),
    clearFinished: () => invoke('job:clearFinished'),
    onUpdate: (cb) => {
      const handler = (_e, jobs) => cb(jobs);
      ipcRenderer.on('jobs:update', handler);
      return () => ipcRenderer.removeListener('jobs:update', handler);
    }
  },
  library: {
    list: () => invoke('lib:list'),
    remove: (p) => invoke('lib:delete', p),
    disk: () => invoke('lib:disk')
  },
  shell: {
    openPath: (p) => invoke('shell:openPath', p),
    showItem: (p) => invoke('shell:showItem', p),
    openDir: (p) => invoke('shell:openDir', p),
    openExternal: (u) => invoke('shell:openExternal', u)
  }
});
