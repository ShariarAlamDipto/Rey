'use strict';
// Bridge for the transparent drawing overlay.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlay', {
  onDraw: (fn) => ipcRenderer.on('draw', (_e, p) => fn(p)),
  onClear: (fn) => ipcRenderer.on('clear', () => fn()),
  onGlow: (fn) => ipcRenderer.on('glow', (_e, on) => fn(on === true)),
  onOrigin: (fn) => ipcRenderer.on('overlay:origin', (_e, p) => fn({ x: Number(p?.x) || 0, y: Number(p?.y) || 0 })),
  onRegionStart: (fn) => ipcRenderer.on('region:start', () => fn()),
  onRegionStop: (fn) => ipcRenderer.on('region:stop', () => fn()),
  regionDone: (drag) => ipcRenderer.send('region:done', drag),
  regionCancel: () => ipcRenderer.send('region:cancel'),
  regionDragging: (on) => ipcRenderer.send('region:dragging', on === true),
  closeTargets: (list) => ipcRenderer.send('overlay:close-targets', list),
  writingClosed: (id) => ipcRenderer.send('overlay:writing-closed', String(id).slice(0, 64)),
  onBuddy: (kind, fn) => {
    if (!['cursor', 'state', 'point', 'visible'].includes(kind)) throw new Error(`Unknown buddy event ${kind}`);
    ipcRenderer.on(`buddy:${kind}`, (_e, p) => fn(p));
  },
});
