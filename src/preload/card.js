'use strict';
// Narrow bridge for the card (replies, typing, settings, voices). No Node APIs are exposed.
const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = ['card:show', 'card:blur', 'status', 'packs:progress'];

contextBridge.exposeInMainWorld('rey', {
  on: (channel, fn) => {
    if (!EVENTS.includes(channel)) throw new Error(`Unknown channel ${channel}`);
    ipcRenderer.on(channel, (_e, payload) => fn(payload));
  },
  setHeight: (h) => ipcRenderer.send('card:height', h),
  hide: () => ipcRenderer.send('card:hide'),
  quit: () => ipcRenderer.send('app:quit'),
  askText: (question, includeScreen) => ipcRenderer.send('ask:text', { question, includeScreen }),
  toggleMic: () => ipcRenderer.send('mic:toggle'),
  stop: () => ipcRenderer.send('stop'),
  grantPcAccess: () => ipcRenderer.invoke('pc-access:grant'),
  revokePcAccess: () => ipcRenderer.invoke('pc-access:revoke'),
  startRegion: () => ipcRenderer.send('region:start'),
  selectDisplay: (id) => ipcRenderer.invoke('capture:select-display', id),
  startTask: () => ipcRenderer.send('task:start'),
  declineTask: () => ipcRenderer.send('task:decline'),
  approve: (ok) => ipcRenderer.send('task:approve', ok === true),
  openStudio: () => ipcRenderer.send('studio:open'),
  openDataFolder: () => ipcRenderer.send('open:data'),
  copy: (text) => ipcRenderer.send('copy:text', text),
  savePdf: () => ipcRenderer.invoke('pdf:save-solution'),
  showPdf: () => ipcRenderer.send('pdf:show'),
  getStatus: () => ipcRenderer.invoke('status:get'),
  refreshStatus: () => ipcRenderer.invoke('status:refresh'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  getHistory: () => ipcRenderer.invoke('history:get'),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  newSession: () => ipcRenderer.send('session:new'),
  getSessions: () => ipcRenderer.invoke('sessions:list'),
  loadSession: (id) => ipcRenderer.invoke('sessions:load', id),
  deleteSession: (id) => ipcRenderer.invoke('sessions:delete', id),
  compactContext: () => ipcRenderer.invoke('session:compact'),
  windowsVoices: () => ipcRenderer.invoke('voices:windows'),
  previewVoice: () => ipcRenderer.invoke('voice:preview'),
  installPacks: (ids) => ipcRenderer.invoke('packs:install', ids),
  openSpeechPrivacy: () => ipcRenderer.send('privacy:speech'),
});
