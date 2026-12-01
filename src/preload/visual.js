'use strict';
// Bridge for the floating visual card (3D model / diagram).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('reyVisual', {
  onShow: (fn) => ipcRenderer.on('visual:show', (_e, p) => fn(p)),
  onFocus: (fn) => ipcRenderer.on('visual:focus', (_e, ids) => fn(ids)),
  undo: () => ipcRenderer.send('visual:undo'),
  close: () => ipcRenderer.send('visual:close'),
  openInStudio: () => ipcRenderer.send('visual:studio'),
  askAboutPart: (part) => ipcRenderer.send('visual:askPart', part),
});
