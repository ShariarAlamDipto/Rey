'use strict';
// Asks the AI for a 3D model and saves a picture of how Rey's visual card renders it.
// Usage: node scripts/launch.js scripts/render-visual.js "<request>" <out.png> [claude|codex]

const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { askProvider } = require('../src/main/providers');
const { createVisual } = require('../src/main/windows');

app.whenReady().then(async () => {
  const [request, out, provider = 'claude'] = process.argv.slice(2);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-render-'));
  try {
    const res = await askProvider({ provider, question: request, history: [], image: null, cursor: null, regionSelected: false, settings: { provider, claudeModel: process.env.REY_MODEL || '' }, cwd: dir });
    if (!res.ok || !res.reply.visual) throw new Error(res.error || 'no visual in reply');
    const win = createVisual();
    win.setContentProtection(false);
    await new Promise((r) => win.webContents.once('did-finish-load', r));
    win.showInactive();
    win.webContents.send('visual:show', { visual: res.reply.visual, canUndo: false });
    await new Promise((r) => setTimeout(r, 1500));
    fs.writeFileSync(out, (await win.webContents.capturePage()).toPNG());
    process.stdout.write(`saved ${out}: ${res.reply.visual.title}, ${res.reply.visual.objects.length} parts\nsaid: ${res.reply.speech}\n`);
  } catch (err) {
    process.stdout.write(`FAILED: ${err.message}\n`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(0);
});
