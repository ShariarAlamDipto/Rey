'use strict';
// Renders Rey's handwriting in the real overlay page (no model calls) over a light and a dark
// background and saves PNGs to artifacts/handwriting/, so the look can be checked by eye.
// Usage: node scripts/launch.js scripts/handwriting-render.js   (a window shows for ~15 s)
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createOverlay } = require('../src/main/windows');
const { writingToOverlay } = require('../src/main/handwriting');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const out = path.join(__dirname, '..', 'artifacts', 'handwriting');
const SIZE = { width: 1200, height: 720 };

// A worked bearings problem, line by line (continuation lines have no position), plus notes.
const MARKS = [
  { kind: 'write', text: 'Bearing of B from A = 065°', x: 0.5, y: 0.08, w: 0 },
  { kind: 'write', text: 'AC² = 8² + 5² − 2(8)(5)cos 115°' },
  { kind: 'write', text: 'AC² = 89 + 33.81 = 122.81' },
  { kind: 'write', text: 'AC = √122.81 ≈ 11.1 km', color: 'red' },
  { kind: 'write', text: 'sin θ = opp / hyp,  x^{n+1} ≥ a_1 → ∞ (α, β, π, Δ)' },
  { kind: 'note', text: 'this is the North line', x: 0.06, y: 0.62, w: 0 },
  { kind: 'note', text: 'angle 115° here', x: 0.24, y: 0.8, w: 0, color: 'blue' },
];

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  fs.mkdirSync(out, { recursive: true });
  const win = createOverlay();
  win.setContentProtection(false);
  win.setBounds({ x: 30, y: 30, ...SIZE });
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) errors.push(msg); });
  win.showInactive();
  let card = null;
  const items = [];
  const missing = new Set();
  for (const m of MARKS) {
    const r = writingToOverlay({ x: null, y: null, ...m }, { display: SIZE, card });
    card = r.card;
    r.missing.forEach((c) => missing.add(c));
    if (r.item) items.push(r.item);
  }
  for (const [name, bg] of [['light', '#ffffff'], ['dark', '#1f2430']]) {
    await win.webContents.executeJavaScript(`document.body.style.background = ${JSON.stringify(bg)}; 1`);
    win.webContents.send('draw', { items, ttlMs: 60000, numbered: false });
    const started = Date.now();
    await wait(1500);
    const half = path.join(out, `writing-${name}-midway.png`);
    fs.writeFileSync(half, (await win.webContents.capturePage()).toPNG());
    await wait(14000);
    const file = path.join(out, `writing-${name}.png`);
    fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());
    process.stdout.write(`rendered ${file} (and midway) after ${Date.now() - started} ms\n`);
  }
  const strokes = items.reduce((n, i) => n + i.strokes.length, 0);
  const points = items.reduce((n, i) => n + i.strokes.reduce((a, s) => a + s.length, 0), 0);
  process.stdout.write(`blocks=${items.length} strokes=${strokes} points=${points} payload=${(JSON.stringify(items).length / 1024).toFixed(1)} KB missing=${JSON.stringify([...missing])}\n`);
  process.stdout.write(`renderer errors: ${JSON.stringify(errors)}\n`);
  app.exit(errors.length ? 1 : 0);
});
