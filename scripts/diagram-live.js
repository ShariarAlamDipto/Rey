'use strict';
// Live diagram check: asks Claude for a teaching diagram through Rey's own structured path (fast
// model, no screenshot), times it, then plays it in the real visual card and snapshots it while it
// draws itself in (artifacts/diagram/draw-*.png). Halfway through it "talks about" the last part
// to check that the part being explained is drawn at once.
// Usage: node scripts/launch.js scripts/diagram-live.js ["question"]   (1 Claude call)
const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { askProvider } = require('../src/main/providers');
const { createVisual } = require('../src/main/windows');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const QUESTION = process.argv.slice(2).find((a) => !a.startsWith('-') && !a.endsWith('.js'))
  || 'draw a diagram to visualize how the halfword 30000 is stored in memory as two bytes on a little-endian ARM board, with R0 pointing at the first byte';
const out = path.join(__dirname, '..', 'artifacts', 'diagram');

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  fs.mkdirSync(out, { recursive: true });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-diagram-'));
  const t = Date.now();
  const res = await askProvider({ provider: 'claude', question: QUESTION, history: [], image: null, cursor: null, regionSelected: false, cwd,
    settings: { claudeModel: 'sonnet', claudeEffort: 'low' }, visualSummary: '', requireGrounding: false });
  const ms = Date.now() - t;
  if (!res.ok || !res.reply.visual) { process.stdout.write(`FAIL  no diagram (${res.ok ? res.reply.visualDropped || 'visual none' : res.error}) after ${ms} ms\n`); app.exit(1); return; }
  const v = res.reply.visual;
  process.stdout.write(`diagram "${v.title}" kind=${v.kind} parts=${v.objects.length} in ${(ms / 1000).toFixed(1)} s, out=${res.meta.outTokens} tokens\n`);
  process.stdout.write(`beats: ${res.reply.beats.map((b) => `[${b.focus.join(',')}] ${b.say.slice(0, 60)}`).join('\n       ')}\n`);
  const win = createVisual();
  win.setContentProtection(false);
  win.setBounds({ x: 60, y: 60, width: 720, height: 620 });
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  const errors = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); });
  win.showInactive();
  win.webContents.send('visual:show', { visual: v, canUndo: false });
  const state = () => win.webContents.executeJavaScript("({ hidden: document.querySelectorAll('#diagram .part.unbuilt').length, parts: document.querySelectorAll('#diagram .part').length })");
  const snaps = [];
  for (const at of [300, 1800]) { await wait(at - (snaps.at(-1)?.at || 0)); snaps.push({ at, ...(await state()) }); fs.writeFileSync(path.join(out, `draw-${at}ms.png`), (await win.webContents.capturePage()).toPNG()); }
  const last = v.objects.at(-1).id;
  win.webContents.send('visual:focus', [last]);
  await wait(150);
  const lastDrawn = await win.webContents.executeJavaScript(`!document.querySelector('#diagram .part[data-id="${last}"]').classList.contains('unbuilt')`);
  await wait(v.objects.length * 800 + 1500);
  snaps.push({ at: 'end', ...(await state()) });
  fs.writeFileSync(path.join(out, 'draw-end.png'), (await win.webContents.capturePage()).toPNG());
  for (const s of snaps) process.stdout.write(`  at ${String(s.at).padEnd(5)} ${s.parts - s.hidden}/${s.parts} parts drawn\n`);
  const ok = snaps[0].hidden > 0 && snaps[1].hidden < snaps[0].hidden && snaps.at(-1).hidden === 0 && lastDrawn && !errors.length;
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  draws in progressively, the part being talked about is drawn at once (${lastDrawn}), all drawn at the end; errors=${JSON.stringify(errors)}\n`);
  app.exit(ok ? 0 : 1);
});
