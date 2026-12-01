'use strict';
// IPC for the 3D studio: project save/open through native dialogs (the renderer never
// chooses arbitrary paths), PNG export, and explicit "Ask AI about this view".

const fsp = require('node:fs/promises');
const crypto = require('node:crypto');
const { nativeImage } = require('electron');
const { isTrustedFrame } = require('./trusted-frame');
const { decodePng } = require('./media-limits');

const MAX_PROJECT_BYTES = 50 * 1024 * 1024;
const PROJECT_FILTER = [{ name: 'Rey 3D project', extensions: ['sb3d'] }];
const PNG_PREFIX = 'data:image/png;base64,';

// Projects can be 50 MB: reads and writes are asynchronous so the main thread (talk key,
// island, speech) keeps running while one is saved or opened.
async function writeAtomic(file, data) {
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  await fsp.writeFile(tmp, data, { flag: 'wx' });
  try { await fsp.rename(tmp, file); } catch (error) { await fsp.unlink(tmp).catch(() => { /* retain original failure */ }); throw error; }
}

async function readProject(file) {
  const handle = await fsp.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_PROJECT_BYTES) throw new Error('Project file is not a regular bounded file.');
    const buffer = Buffer.alloc(stat.size + 1);
    let count = 0, n;
    while (count < buffer.length && (n = (await handle.read(buffer, count, buffer.length - count, null)).bytesRead) > 0) count += n;
    if (count > stat.size) throw new Error('Project changed while opening. Try again.');
    return buffer.subarray(0, count).toString('utf8');
  } finally { await handle.close(); }
}

function registerStudioIpc({ ipcMain, dialog, getStudio, controller }) {
  const fromStudio = (e) => {
    const s = getStudio();
    return isTrustedFrame(e, s, 'studio/studio.html');
  };

  // Only paths the user picked in a dialog are ever written.
  let currentProject = null;
  let pendingOpen = null;

  ipcMain.handle('studio:save', async (e, { json, saveAs = false } = {}) => {
    if (!fromStudio(e) || typeof json !== 'string' || json.length > MAX_PROJECT_BYTES || Buffer.byteLength(json, 'utf8') > MAX_PROJECT_BYTES) return { ok: false, error: 'Invalid project data.' };
    let file = saveAs ? null : currentProject;
    if (!file) {
      const r = await dialog.showSaveDialog(getStudio(), { title: 'Save 3D project', defaultPath: 'my-object.sb3d', filters: PROJECT_FILTER });
      if (r.canceled || !r.filePath) return { ok: false, error: 'cancelled' };
      file = r.filePath;
    }
    try { await writeAtomic(file, json); currentProject = file; return { ok: true, path: file }; } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('studio:new', (e) => { if (!fromStudio(e)) return false; currentProject = null; pendingOpen = null; return true; });

  ipcMain.handle('studio:acceptOpen', (e, token) => {
    if (!fromStudio(e) || !pendingOpen || pendingOpen.owner !== e.sender.id || pendingOpen.token !== token || Date.now() > pendingOpen.expires) return { ok: false, error: 'Open request expired or replaced.' };
    currentProject = pendingOpen.file;
    pendingOpen = null;
    return { ok: true };
  });

  ipcMain.handle('studio:open', async (e) => {
    if (!fromStudio(e)) return { ok: false, error: 'denied' };
    pendingOpen = null;
    const r = await dialog.showOpenDialog(getStudio(), { title: 'Open 3D project', properties: ['openFile'], filters: PROJECT_FILTER });
    if (r.canceled || !r.filePaths[0]) return { ok: false, error: 'cancelled' };
    const file = r.filePaths[0];
    try {
      const json = await readProject(file);
      pendingOpen = { file, token: crypto.randomUUID(), owner: e.sender.id, expires: Date.now() + 30000 };
      return { ok: true, path: file, json, token: pendingOpen.token };
    } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('studio:exportPng', async (e, dataUrl) => {
    if (!fromStudio(e)) return { ok: false, error: 'denied' };
    const png = decodePng(dataUrl);
    if (!png) return { ok: false, error: 'Invalid or oversized PNG (8 MB, 16 megapixels maximum).' };
    const r = await dialog.showSaveDialog(getStudio(), { title: 'Export PNG preview', defaultPath: 'my-object.png', filters: [{ name: 'PNG image', extensions: ['png'] }] });
    if (r.canceled || !r.filePath) return { ok: false, error: 'cancelled' };
    try { await writeAtomic(r.filePath, png.bytes); return { ok: true, path: r.filePath }; } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('studio:ask', async (e, { question, dataUrl } = {}) => {
    if (!fromStudio(e) || typeof question !== 'string' || !question.trim() || typeof dataUrl !== 'string' || !dataUrl.startsWith(PNG_PREFIX)) {
      return { ok: false, error: 'Type a question first.' };
    }
    const png = decodePng(dataUrl);
    if (!png) return { ok: false, error: 'Invalid or oversized view image.' };
    const image = nativeImage.createFromBuffer(png.bytes);
    if (image.isEmpty()) return { ok: false, error: 'Could not read the view image.' };
    return controller.askStudio(question.trim().slice(0, 2000), image.toJPEG(85));
  });
}

module.exports = { registerStudioIpc };
