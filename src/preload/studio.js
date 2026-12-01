'use strict';
// Bridge for the 3D studio window. File paths are chosen by native dialogs in main.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('studioHost', {
  newProject: () => ipcRenderer.invoke('studio:new'),
  save: (json, saveAs) => ipcRenderer.invoke('studio:save', { json, saveAs }),
  open: () => ipcRenderer.invoke('studio:open'),
  acceptOpen: (token) => ipcRenderer.invoke('studio:acceptOpen', token),
  exportPng: (dataUrl) => ipcRenderer.invoke('studio:exportPng', dataUrl),
  ask: (question, dataUrl) => ipcRenderer.invoke('studio:ask', { question, dataUrl }),
  onScene: (fn) => ipcRenderer.on('studio:scene', (_e, p) => fn(p)),
});
