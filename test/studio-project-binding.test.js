'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { registerStudioIpc } = require('../src/main/studio-ipc');
const { pageUrl } = require('../src/main/trusted-frame');

test('rejected project open cannot replace the existing save destination; commit requires current token', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-project-binding-'));
  try {
    const a = path.join(dir, 'a.sb3d'), b = path.join(dir, 'rejected.sb3d');
    fs.writeFileSync(b, 'not a valid project');
    const handlers = new Map();
    const frame = { url: pageUrl('studio/studio.html') };
    const wc = { id: 17, mainFrame: frame, getURL: () => frame.url };
    const win = { webContents: wc, isDestroyed: () => false };
    const event = { sender: wc, senderFrame: frame };
    registerStudioIpc({ ipcMain: { handle: (name, fn) => handlers.set(name, fn) }, dialog: {
      showSaveDialog: async () => ({ canceled: false, filePath: a }),
      showOpenDialog: async () => ({ canceled: false, filePaths: [b] }),
    }, getStudio: () => win, controller: {} });
    const invoke = (name, value) => handlers.get(name)(event, value);
    assert.equal((await invoke('studio:save', { json: 'original A' })).ok, true);
    const candidate = await invoke('studio:open');
    assert.equal(candidate.ok, true);
    // Renderer rejects candidate.json; no acceptOpen is sent.
    assert.equal((await invoke('studio:save', { json: 'updated A' })).ok, true);
    assert.equal(fs.readFileSync(a, 'utf8'), 'updated A');
    assert.equal(fs.readFileSync(b, 'utf8'), 'not a valid project');
    assert.equal((await invoke('studio:acceptOpen', 'wrong-token')).ok, false);
    await invoke('studio:new');
    assert.equal((await invoke('studio:acceptOpen', candidate.token)).ok, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
