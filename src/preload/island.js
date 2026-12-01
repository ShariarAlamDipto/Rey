'use strict';
// Narrow bridge for the island. No Node APIs are exposed.
const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = ['island:state', 'island:status', 'island:hover', 'caption', 'mic:arm', 'mic:start', 'mic:stop', 'mic:cancel', 'tts:play', 'tts:stop'];

contextBridge.exposeInMainWorld('rey', {
  on: (channel, fn) => {
    if (!EVENTS.includes(channel)) throw new Error(`Unknown channel ${channel}`);
    ipcRenderer.on(channel, (_e, payload) => fn(payload));
  },
  tap: () => ipcRenderer.send('island:tap'),
  talkStart: () => ipcRenderer.send('talk:start'),
  talkEnd: () => ipcRenderer.send('talk:end'),
  type: () => ipcRenderer.send('island:type'),
  capture: () => ipcRenderer.send('island:capture'),
  more: () => ipcRenderer.send('island:more'),
  menu: () => ipcRenderer.send('island:menu'),
  quit: () => ipcRenderer.send('app:quit'),
  drag: (x, y) => ipcRenderer.send('island:drag', { x, y }),
  dragEnd: () => ipcRenderer.send('island:dragEnd'),
  hitRect: (rect) => ipcRenderer.send('island:hit-rect', rect),
  hold: (on) => ipcRenderer.send('island:hold', on === true),
  sendAudio: (sessionId, wav) => ipcRenderer.send('audio:done', { sessionId, wav }),
  silent: (sessionId) => ipcRenderer.send('audio:silent', { sessionId }),
  audioError: (message) => ipcRenderer.send('audio:error', String(message)),
  ttsEnded: (id) => ipcRenderer.send('tts:ended', id),
});
