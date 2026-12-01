'use strict';
// Visual check: "Okay, draw me a triangle." (and a square + circle) through the real Controller
// into the real overlay window; saves a picture of what is drawn on screen.
// Usage: node scripts/launch.js scripts/shape-check.js <out-dir>
const { app, screen } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOverlay, coverDisplay } = require('../src/main/windows');
const { Controller } = require('../src/main/controller');
const { Store } = require('../src/main/store');

app.whenReady().then(async () => {
  const outDir = process.argv[2] || os.tmpdir();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-shape-'));
  const store = new Store(dir);
  store.updateSettings({ provider: 'claude', speak: false });
  const overlay = createOverlay();
  overlay.setContentProtection(false);
  await new Promise((r) => overlay.webContents.once('did-finish-load', r));
  const display = screen.getPrimaryDisplay();
  const logs = [];
  const visuals = [];
  const c = new Controller({
    store, speech: { stop() {}, speakBeats: async () => {}, speakStream: () => ({ push() {}, end() {}, done: Promise.resolve() }) },
    online: { blocked: null }, desktop: { request: async () => ({ ok: false }) }, driver: { running: false, stop() {} }, workDir: dir,
    log: (m) => logs.push(m),
    ui: {
      island() {}, card() {}, hideCard() {}, overlayInteractive() {}, buddy() {},
      overlay: (ch, p) => overlay.webContents.send(ch, p),
      coverDisplay: (d) => coverDisplay(overlay, d),
      visual: (a, p) => { if (a === 'show') visuals.push(p.visual.title); },
    },
  });
  for (const [name, q] of [['triangle', 'Okay, draw me a triangle.'], ['square-circle', 'can you draw a red square and a circle']]) {
    c.session = { id: name, purpose: 'ask', display, cursor: null, region: null, image: Buffer.from('fake'), imageSize: { width: 1366, height: 768 }, at: Date.now() };
    const t = Date.now();
    await c.respond(q, { spoken: true });
    await new Promise((r) => setTimeout(r, 900)); // let the draw-in animation finish
    const marks = await overlay.webContents.executeJavaScript('document.getElementById("marks").childElementCount');
    const img = await overlay.webContents.capturePage();
    const file = path.join(outDir, `shape-${name}.png`);
    fs.writeFileSync(file, img.resize({ width: 960 }).toPNG());
    process.stdout.write(`${name}: "${q}" -> ${Date.now() - t} ms, ${marks} SVG elements on screen, card opened: ${visuals.length > 0}; ${logs.filter((l) => /drew|ask/.test(l)).slice(-1)[0]}\nsaved ${file}\n`);
    c.stopAll({ quiet: true });
  }
  app.exit(0);
});
