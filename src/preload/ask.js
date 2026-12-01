'use strict';
// Narrow bridge for the Allow pop-up. No Node APIs are exposed.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rey', {
  on: (channel, fn) => {
    if (channel !== 'ask:show') throw new Error(`Unknown channel ${channel}`);
    ipcRenderer.on(channel, (_e, payload) => fn(payload));
  },
  answer: (ok) => ipcRenderer.send('ask:answer', ok === true),
});
