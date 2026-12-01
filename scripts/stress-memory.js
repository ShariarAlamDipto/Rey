'use strict';
// Leak check: repeats the same workload (question storm, drawing load, 3D card churn) for
// several rounds on the real app with fake AI, and prints memory per process each round.
// A leak keeps growing round after round; normal caching levels off after the first rounds.
// Usage: node scripts/launch.js scripts/stress-memory.js [--rounds=6]   (no mouse use)
const { app, BrowserWindow, screen } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROUNDS = Number((process.argv.find((a) => a.startsWith('--rounds=')) || '--rounds=6').slice(9));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let seed = 11;
const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const pick = (list) => list[Math.floor(rand() * list.length)];

require('../src/main/providers/claude-stream').streamClaude = async ({ signal, onText }) => {
  for (const p of ['Sure. ', 'Here. [POINT:40,30:save] ', 'Done [CIRCLE:40,30,60,30:x].']) { await wait(80); if (signal?.aborted) return { ok: false, error: 'cancelled' }; onText(p); }
  return { ok: true, text: 'ok', meta: {} };
};
require('../src/main/providers').askProvider = async ({ signal }) => { await wait(150); return signal?.aborted ? { ok: false, error: 'cancelled' } : { ok: true, reply: { speech: 'Here.', details: '', task: '', beats: [{ say: 'Here.', marks: [], focus: [] }], annotations: [], visual: null }, meta: {} }; };
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'rey-stress-mem-')));
require('../src/main/main.js');
const { createVisual } = require('../src/main/windows');
const { checkFigure, checkSummary } = require('../src/main/figure-check');

const byPage = (page) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().endsWith(page));

/** Memory (MB) per process: main, GPU, each Rey window, other. */
function breakdown() {
  const names = new Map(BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).map((w) => [w.webContents.getOSProcessId(), w.webContents.getURL().split('/renderer/')[1]?.split('/')[0] || 'page']));
  const out = {};
  for (const m of app.getAppMetrics()) {
    const key = m.type === 'Browser' ? 'main' : m.type === 'GPU' ? 'gpu' : names.get(m.pid) || m.type.toLowerCase();
    out[key] = (out[key] || 0) + Math.round(m.memory.workingSetSize / 1024);
  }
  out.total = Object.values(out).reduce((a, b) => a + b, 0);
  return out;
}

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  await wait(4500);
  const card = byPage('card/card.html');
  const overlay = byPage('overlay/overlay.html');
  const display = screen.getPrimaryDisplay();
  await card.webContents.executeJavaScript('rey.setSettings({ speak: false })');
  const figure = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'artifacts', 'figure-bench', 'cuboid-figure.json'), 'utf8'));
  const report = checkFigure(figure);
  const visual = { kind: 'figure', title: figure.title, figure, checks: report.checks, summary: checkSummary(report, figure) };
  const rows = [{ round: 0, ...breakdown() }];
  for (let round = 1; round <= ROUNDS; round++) {
    for (let i = 0; i < 40; i++) { await card.webContents.executeJavaScript(`rey.askText('where is save #${i}', false)`); await wait(60); }
    await wait(1500);
    await card.webContents.executeJavaScript('rey.stop()');
    for (let i = 0; i < 200; i++) {
      overlay.webContents.send('draw', { items: Array.from({ length: 6 }, () => ({ kind: pick(['circle', 'box', 'highlight', 'underline', 'arrow']), cx: rand() * display.bounds.width, cy: rand() * display.bounds.height, w: 120, h: 40, label: 'x', color: 'red', points: [] })), ttlMs: 20000, append: i % 10 !== 0 });
      if (i % 50 === 49) overlay.webContents.send('clear');
      await wait(5);
    }
    overlay.webContents.send('clear');
    for (let i = 0; i < 15; i++) {
      const win = createVisual();
      await new Promise((r) => win.webContents.once('did-finish-load', r));
      win.webContents.send('visual:show', { visual, canUndo: false });
      await wait(100);
      win.destroy();
    }
    await wait(4000); // let renderers settle
    rows.push({ round, ...breakdown() });
  }
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => k !== 'round');
  process.stdout.write(`round ${keys.map((k) => k.padStart(8)).join('')}\n`);
  for (const r of rows) process.stdout.write(`${String(r.round).padStart(5)} ${keys.map((k) => String(r[k] ?? '-').padStart(8)).join('')}\n`);
  const late = rows.slice(2).map((r) => r.total);
  const slope = late.length > 1 ? (late.at(-1) - late[0]) / (late.length - 1) : 0;
  process.stdout.write(`growth per round after round 2: ${slope >= 0 ? '+' : ''}${slope.toFixed(1)} MB (${slope < 15 ? 'levels off: no leak' : 'keeps growing: likely leak'})\n`);
  app.exit(0);
});
