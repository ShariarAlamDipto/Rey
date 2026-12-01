'use strict';
// Stress test of the REAL app (main.js, every window and handler) with a throwaway profile.
// AI calls are replaced by fakes (no tokens, no sound) unless --live is given.
//   A. island hammering: random real-mouse actions, every click must arrive
//   B. question storm: typed questions faster than Rey can answer, then Stop
//   C. drawing load: batches of marks + buddy pointing on the overlay
//   D. 3D card churn: figure/model window opened and closed repeatedly
//   E. garbage input: random/broken data through every parser
//   (--live) F. real Claude burst: rapid questions with interruptions, no orphan processes
// Measures memory of all Rey processes, windows, helper processes, uncaught/renderer errors.
// Usage: node scripts/launch.js scripts/stress.js [--live] [--seed=N]   (hands off the mouse ~3 min)
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const LIVE = process.argv.includes('--live');
let seed = Number((process.argv.find((a) => a.startsWith('--seed=')) || '--seed=7').slice(7));
const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const pick = (list) => list[Math.floor(rand() * list.length)];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Fake AI (installed before the app loads, so the controller picks them up) --------------
// Phases A-E always use the fakes; only phase F (--live) passes calls through to real Claude.
const fakeCalls = { talk: 0, ask: 0, figure: 0, cancelled: 0 };
let realNow = false;
{
  const stream = require('../src/main/providers/claude-stream');
  const realStream = stream.streamClaude;
  stream.streamClaude = async (req) => {
    if (realNow) return realStream(req);
    const { signal, onText } = req;
    fakeCalls.talk += 1;
    const parts = ['Sure. ', 'The save button is top left. [POINT:40,30:save] ', 'Click it [CIRCLE:40,30,60,30:here] and you are done.'];
    for (const p of parts) {
      await wait(60 + rand() * 120);
      if (signal?.aborted) { fakeCalls.cancelled += 1; return { ok: false, error: 'cancelled' }; }
      onText(p);
    }
    return { ok: true, text: parts.join(''), meta: { provider: 'fake', firstTokenMs: 60, inTokens: 0, cachedTokens: 0, outTokens: 0 } };
  };
  const providers = require('../src/main/providers');
  const realAsk = providers.askProvider;
  providers.askProvider = async (req) => {
    if (realNow) return realAsk(req);
    const { signal } = req;
    fakeCalls.ask += 1;
    await wait(150);
    if (signal?.aborted) { fakeCalls.cancelled += 1; return { ok: false, error: 'cancelled' }; }
    return { ok: true, reply: { speech: 'Here it is.', details: '', task: '', beats: [{ say: 'Here it is.', marks: [], focus: [] }], annotations: [], visual: null }, meta: { provider: 'fake' } };
  };
}

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'rey-stress-')));
const errors = [];
process.on('uncaughtException', (err) => errors.push(`uncaught: ${err.stack || err}`));
process.on('unhandledRejection', (err) => errors.push(`unhandled rejection: ${(err && err.stack) || err}`));
require('../src/main/main.js');
const { HelperClient } = require('../src/main/helper-client');

const seen = [];
for (const ch of ['island:type', 'island:more', 'island:capture', 'island:tap', 'island:dragEnd', 'talk:start', 'talk:end', 'region:done', 'region:cancel']) ipcMain.on(ch, () => seen.push(ch));
const rendererErrors = [];
app.on('web-contents-created', (_e, wc) => wc.on('console-message', (d) => { if (d.level === 'error') rendererErrors.push(`${d.message} (${d.sourceId}:${d.lineNumber})`); }));

const byPage = (page) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().endsWith(page));
const memMB = () => Math.round(app.getAppMetrics().reduce((a, m) => a + m.memory.workingSetSize, 0) / 1024);
const procCount = (name) => {
  try { return Number(execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "Name='${name}'" | Where-Object { $_.ParentProcessId -eq ${process.pid} -or $_.CommandLine -match 'rey-stress' }).Count`], { encoding: 'utf8', windowsHide: true }).trim() || 0); } catch { return -1; }
};
const results = [];
const check = (name, pass, detail = '') => { results.push({ name, pass: Boolean(pass), detail }); process.stdout.write(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}\n`); };
const snapshot = (label) => ({ label, mem: memMB(), windows: BrowserWindow.getAllWindows().length, helpers: procCount('powershell.exe'), claude: procCount('claude.exe') });

app.whenReady().then(async () => {
  await wait(4500);
  const island = byPage('island/island.html');
  const card = byPage('card/card.html');
  const overlay = byPage('overlay/overlay.html');
  const display = screen.getPrimaryDisplay();
  island.setBounds({ ...island.getBounds(), x: display.workArea.x + 80, y: display.workArea.y + 300 });
  await card.webContents.executeJavaScript("rey.setSettings({ speak: false, provider: 'claude' })");
  const desktop = new HelperClient('desktop', { log: () => {} });
  desktop.start();
  await wait(600);
  const snaps = [snapshot('start')];
  process.stdout.write(`start: ${JSON.stringify(snaps[0])}\n`);

  // ---- A. Island hammering -------------------------------------------------------------
  const centres = await island.webContents.executeJavaScript(`Object.fromEntries([...document.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return [b.id, [r.left + r.width / 2, r.top + r.height / 2]]; }).concat([['body', (() => { const r = document.querySelector('.name').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()]]))`);
  const phys = (x, y) => { const p = screen.dipToScreenPoint({ x, y }); return { x: Math.round(p.x), y: Math.round(p.y) }; };
  const at = (id) => { const b = island.getBounds(); return phys(b.x + centres[id][0], b.y + centres[id][1]); };
  const click = (p) => desktop.request('click', { ...p, button: 'left', count: 1 });
  const screenPoint = () => phys(display.bounds.x + display.bounds.width * (0.45 + rand() * 0.3), display.bounds.y + display.bounds.height * (0.45 + rand() * 0.3));
  const actions = {
    type: async () => { await click(at('typeBtn')); return 'island:type'; },
    more: async () => { await click(at('moreBtn')); return 'island:more'; },
    tap: async () => { await click(at('body')); return 'island:tap'; },
    captureClick: async () => { await click(at('captureBtn')); await wait(350); await click(screenPoint()); return 'region:done'; },
    captureEsc: async () => { await click(at('captureBtn')); await wait(350); await desktop.request('keys', { vks: [0x1b] }); return 'region:cancel'; },
    micTapTap: async () => { await click(at('micBtn')); await wait(400); await click(at('micBtn')); return 'talk:end'; },
    drag: async () => {
      const a = at('body'); const dx = Math.round((rand() - 0.5) * 160);
      await desktop.request('drag', { x: a.x, y: a.y, x2: a.x + dx, y2: a.y + 40 });
      await wait(200);
      island.setBounds({ ...island.getBounds(), x: display.workArea.x + 80, y: display.workArea.y + 300 }); // back to a known place
      return 'island:dragEnd';
    },
  };
  const N = 150;
  let arrived = 0;
  const misses = [];
  const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    const name = pick(Object.keys(actions));
    const before = seen.length;
    const expect = await actions[name]();
    await wait(260 + rand() * 120);
    if (seen.slice(before).includes(expect)) arrived += 1; else misses.push(`${i}:${name}`);
  }
  check(`A. island hammering: ${N} random real-mouse actions`, misses.length === 0, `${arrived}/${N} arrived in ${((Date.now() - t0) / 1000).toFixed(0)} s${misses.length ? `; missed ${misses.slice(0, 8).join(', ')}` : ''}`);
  await desktop.request('keys', { vks: [0x1b] });
  await wait(1500);
  const islandState = await island.webContents.executeJavaScript('document.getElementById("island").dataset.state');
  check('A. island back to a normal state afterwards', ['idle', 'transcribing', 'thinking', 'speaking'].includes(islandState), islandState);
  snaps.push(snapshot('after A'));

  // ---- B. Question storm ---------------------------------------------------------------
  const before = { ...fakeCalls };
  const Q = 60;
  for (let i = 0; i < Q; i++) {
    await card.webContents.executeJavaScript(`rey.askText(${JSON.stringify(pick(['what is this', 'explain html', 'where is save', 'circle the save button', 'hi']) + ` #${i}`)}, false)`);
    await wait(40 + rand() * 80);
  }
  await wait(2500);
  const settled = await island.webContents.executeJavaScript('document.getElementById("island").dataset.state');
  check(`B. question storm: ${Q} typed questions, each interrupting the last`, ['idle', 'speaking'].includes(settled) && errors.length === 0,
    `final state ${settled}; fake AI calls ${fakeCalls.talk - before.talk} talk + ${fakeCalls.ask - before.ask} structured, ${fakeCalls.cancelled - before.cancelled} cancelled mid-answer`);
  await card.webContents.executeJavaScript('rey.stop()');
  await wait(600);
  check('B. Stop afterwards leaves Rey idle', (await island.webContents.executeJavaScript('document.getElementById("island").dataset.state')) === 'idle');
  snaps.push(snapshot('after B'));

  // ---- C. Drawing load -------------------------------------------------------------------
  const kinds = ['circle', 'box', 'highlight', 'underline', 'arrow', 'target'];
  const tC = Date.now();
  for (let i = 0; i < 300; i++) {
    const items = Array.from({ length: 6 }, () => ({ kind: pick(kinds), cx: rand() * display.bounds.width, cy: rand() * display.bounds.height, w: rand() * 200, h: rand() * 80, label: pick(['', 'save', 'this one']), color: pick(['red', 'blue', 'yellow']), points: [] }));
    overlay.webContents.send('draw', { items, ttlMs: 20000, append: i % 10 !== 0 });
    if (i % 25 === 0) overlay.webContents.send('buddy:point', { x: rand() * display.bounds.width, y: rand() * display.bounds.height, label: 'here' });
    if (i % 50 === 49) overlay.webContents.send('clear');
    await wait(5);
  }
  await wait(800);
  const marks = await overlay.webContents.executeJavaScript('document.getElementById("marks").childElementCount');
  check('C. drawing load: 300 batches of 6 marks + buddy flights', marks < 400, `${((Date.now() - tC) / 1000).toFixed(1)} s; ${marks} SVG nodes left on screen (old batches are cleared, not piled up)`);
  overlay.webContents.send('clear');
  snaps.push(snapshot('after C'));

  // ---- D. 3D card churn ------------------------------------------------------------------
  const figure = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'artifacts', 'figure-bench', 'cuboid-figure.json'), 'utf8'));
  const { checkFigure, checkSummary } = require('../src/main/figure-check');
  const report = checkFigure(figure);
  const figureVisual = { kind: 'figure', title: figure.title, figure, checks: report.checks, summary: checkSummary(report, figure) };
  const modelVisual = { kind: '3d', title: 'Toy car', basis: 'schematic', assumptions: [], objects: [
    { id: 'body', shape: 'box', x: 0, y: 0.4, z: 0, w: 3, h: 0.8, d: 1.4, rx: 0, ry: 0, rz: 0, color: '#60a5fa', label: 'Body', animate: 'none' },
    { id: 'wheel', shape: 'cylinder', x: 1, y: 0, z: 0.7, w: 0.6, h: 0.3, d: 0.6, rx: 90, ry: 0, rz: 0, color: '#111827', label: 'Wheel', animate: 'none' }] };
  const { createVisual } = require('../src/main/windows');
  const memD0 = memMB();
  let shown = 0;
  for (let i = 0; i < 40; i++) {
    const win = createVisual();
    win.setContentProtection(false);
    await new Promise((r) => win.webContents.once('did-finish-load', r));
    win.webContents.send('visual:show', { visual: i % 2 ? modelVisual : figureVisual, canUndo: false });
    win.showInactive();
    await wait(120);
    const ok = await win.webContents.executeJavaScript('Boolean(window.__visual && window.__visual.model)');
    if (ok) shown += 1;
    win.destroy();
    await wait(60);
  }
  await wait(1500);
  const memD1 = memMB();
  check('D. 3D card: opened, rendered and closed 40 times', shown === 40 && BrowserWindow.getAllWindows().length === snaps[0].windows, `${shown}/40 rendered; windows back to ${BrowserWindow.getAllWindows().length}; memory ${memD0} → ${memD1} MB`);
  snaps.push(snapshot('after D'));

  // ---- E. Garbage input ------------------------------------------------------------------
  const { sanitizeFigure } = require('../src/main/figure-schema');
  const { parseTalkReply } = require('../src/main/talk-prompt');
  const { sanitizeDriveStep } = require('../src/main/drive-actions');
  const { parseOpenCommand } = require('../src/main/open-command');
  const { sanitizeVisual } = require('../src/main/visual-schema');
  const junkValue = (depth = 0) => {
    const r = rand();
    if (depth > 3 || r < 0.15) return pick([null, undefined, NaN, Infinity, -1e308, 0, 1, '', 'A', '<script>', '\u0000', '[CIRCLE:', '9'.repeat(400), true, false]);
    if (r < 0.35) return rand() * 2e6 - 1e6;
    if (r < 0.5) return Array.from({ length: Math.floor(rand() * 50) }, () => String.fromCharCode(Math.floor(rand() * 0xffff))).join('');
    if (r < 0.7) return Array.from({ length: Math.floor(rand() * 6) }, () => junkValue(depth + 1));
    const keys = ['is_figure', 'points', 'edges', 'faces', 'angles', 'given', 'id', 'x', 'y', 'z', 'from', 'to', 'kind', 'status', 'action', 'objects', 'shape', 'value', 'text'];
    return Object.fromEntries(Array.from({ length: Math.floor(rand() * 8) }, () => [pick(keys), junkValue(depth + 1)]));
  };
  const crashes = [];
  let crashCount = 0;
  const tE = Date.now();
  for (let i = 0; i < 20000; i++) {
    const v = junkValue();
    const s = typeof v === 'string' ? v : JSON.stringify(v) || '';
    for (const [name, fn] of [['figure', () => sanitizeFigure(v)], ['figure-json', () => sanitizeFigure(s)], ['talk', () => parseTalkReply(s, { width: 1366, height: 768 })],
      ['drive', () => sanitizeDriveStep(v)], ['open', () => parseOpenCommand(s)], ['visual', () => sanitizeVisual(v)]]) {
      try { fn(); } catch (err) { crashCount += 1; if (crashes.length < 5) crashes.push(`${name}: ${err.message} on ${s.slice(0, 80)}`); }
    }
  }
  check('E. garbage input: 20,000 random values × 6 parsers, no crash', crashCount === 0, `${((Date.now() - tE) / 1000).toFixed(1)} s${crashCount ? `; ${crashCount} crashes, e.g. ${crashes.join(' | ')}` : ''}`);

  // ---- F. Live Claude burst (optional) ---------------------------------------------------
  if (LIVE) {
    realNow = true;
    for (let i = 0; i < 6; i++) {
      await card.webContents.executeJavaScript(`rey.askText(${JSON.stringify(`In one short sentence, what is ${pick(['photosynthesis', 'a vector', 'gravity', 'an atom', 'HTML', 'a bearing'])}?`)}, false)`);
      await wait(i < 5 ? 1200 : 12000); // the first five are interrupted mid-answer, the last completes
    }
    await card.webContents.executeJavaScript('rey.stop()');
    await wait(3000);
    check('F. live burst: 6 real questions, 5 interrupted — no Claude process left running', procCount('claude.exe') === 0, `claude processes now: ${procCount('claude.exe')}`);
  }

  // ---- Totals ----------------------------------------------------------------------------
  await wait(1500);
  snaps.push(snapshot('end'));
  for (const s of snaps) process.stdout.write(`  ${s.label.padEnd(8)} memory ${String(s.mem).padStart(4)} MB · windows ${s.windows} · helper processes ${s.helpers} · claude processes ${s.claude}\n`);
  const growth = snaps.at(-1).mem - snaps[0].mem;
  check('memory after all phases', growth < 250, `${snaps[0].mem} → ${snaps.at(-1).mem} MB (${growth >= 0 ? '+' : ''}${growth} MB)`);
  check('no helper processes leaked', snaps.at(-1).helpers <= snaps[0].helpers + 1, `${snaps[0].helpers} → ${snaps.at(-1).helpers}`);
  check('no uncaught errors in the main process', errors.length === 0, errors.slice(0, 3).join(' | '));
  check('no renderer errors', rendererErrors.length === 0, rendererErrors.slice(0, 3).join(' | '));
  process.stdout.write(`\n${results.filter((r) => r.pass).length}/${results.length} passed\n`);
  desktop.kill();
  app.exit(0);
});
