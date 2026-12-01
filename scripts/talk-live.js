'use strict';
// Live test of fast talk mode through the real Controller (uses your Claude sign-in).
// Uses a generated 1366x768 test screen (never your real screen). Measures time to the first
// speakable sentence, checks the buddy points at the right place, that [DRAW] produces a
// model, and how [TASK] behaves under the safety policy.
// Usage: node scripts/launch.js scripts/talk-live.js

const { app, screen, nativeImage } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Controller } = require('../src/main/controller');
const { Store } = require('../src/main/store');

const results = [];
const check = (name, pass, detail = '') => results.push({ name, pass: Boolean(pass), detail });
const W = 1366;
const H = 768;
const BTN = { x: 1010, y: 600, w: 200, h: 70 };

function makeScreen(file) {
  const ps = `Add-Type -AssemblyName System.Drawing
$b = New-Object System.Drawing.Bitmap ${W}, ${H}; $g = [System.Drawing.Graphics]::FromImage($b); $g.Clear([System.Drawing.Color]::White)
$g.FillRectangle([System.Drawing.Brushes]::LightGray, 0, 0, ${W}, 60)
$g.DrawString('Notes - Untitled', (New-Object System.Drawing.Font 'Segoe UI', 18), [System.Drawing.Brushes]::Black, 20, 14)
$g.DrawString('Shopping list: milk, eggs, bread', (New-Object System.Drawing.Font 'Segoe UI', 22), [System.Drawing.Brushes]::Black, 60, 160)
$g.FillRectangle([System.Drawing.Brushes]::SeaGreen, ${BTN.x}, ${BTN.y}, ${BTN.w}, ${BTN.h})
$g.DrawString('Save', (New-Object System.Drawing.Font 'Segoe UI', 24), [System.Drawing.Brushes]::White, ${BTN.x + 62}, ${BTN.y + 14})
$b.Save('${file.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Jpeg)`;
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true });
}

app.whenReady().then(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-talklive-'));
  const store = new Store(dir);
  store.updateSettings({ provider: 'claude', speak: true, fastTalk: true });
  const file = path.join(dir, 'screen.jpg');
  makeScreen(file);
  const display = screen.getPrimaryDisplay();
  const pushed = [];
  const points = [];
  const visuals = [];
  const islandStates = [];
  let t0 = 0;
  const speech = {
    stop: () => {},
    speakStream: () => ({ push: (s) => pushed.push({ s, ms: Date.now() - t0 }), end() {}, done: Promise.resolve() }),
    speakBeats: async (beats, onBeat) => { beats.forEach((b, i) => onBeat(i)); },
  };
  const controller = new Controller({
    store, speech, online: { blocked: null }, desktop: { request: async () => ({ ok: false }) }, driver: { running: false, stop() {} },
    workDir: dir, log: (m) => { if (/draw|talk/.test(m)) process.stdout.write(`  log: ${m}
`); },
    ui: {
      island: (ch, p) => { if (ch === 'island:state') { islandStates.push(p.state); if (p.state === 'error') process.stdout.write(`  island error: ${p.error}
`); } },
      card: () => {}, hideCard: () => {}, overlay: () => {}, coverDisplay: () => {}, overlayInteractive: () => {},
      visual: (action, p) => { if (action === 'show') visuals.push(p.visual); },
      buddy: (action, p) => { if (action === 'point') points.push({ ...p, ms: Date.now() - t0 }); },
    },
  });
  const session = () => ({ id: 'live', purpose: 'ask', display, cursor: null, region: null, image: fs.readFileSync(file), imageSize: { width: W, height: H }, at: Date.now() });

  try {
    controller.session = session();
    t0 = Date.now();
    await controller.respond('where do I click to save this?', { spoken: true });
    const total = Date.now() - t0;
    const first = pushed[0];
    check('fast talk: first sentence ready to speak', first && first.ms < 7000, first ? `${first.ms} ms ("${first.s.slice(0, 60)}"), whole reply ${total} ms` : 'nothing spoken');
    const cx = ((BTN.x + BTN.w / 2) / W) * display.bounds.width;
    const cy = ((BTN.y + BTN.h / 2) / H) * display.bounds.height;
    const hit = points.find((p) => Math.abs(p.x - cx) < 0.06 * display.bounds.width && Math.abs(p.y - cy) < 0.08 * display.bounds.height);
    check('buddy points at the Save button', hit, JSON.stringify(points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), label: p.label }))) + ` vs ${Math.round(cx)},${Math.round(cy)}`);
    check('reply saved to history', store.history.some((h) => h.question.includes('save')));

    pushed.length = 0; points.length = 0;
    controller.session = session();
    t0 = Date.now();
    await controller.respond('draw me a 3d model of a simple desk lamp', { spoken: true });
    const lamp = visuals.at(-1);
    check('[DRAW] -> a 3D model is shown', lamp && lamp.objects.length >= 3, lamp ? `"${lamp.title}" ${lamp.objects.length} parts in ${Date.now() - t0} ms; said "${(pushed[0] || {}).s || ''}"` : `no visual; states ${islandStates.slice(-4).join(',')}`);

    pushed.length = 0;
    controller.session = session();
    await controller.respond('please open notepad and type hello for me', { spoken: true });
    check('[TASK] respects the safety policy (no automatic takeover)', !controller.driverStarted && controller.state !== 'driving',
      `state=${controller.state}; pending=${JSON.stringify(controller.pendingTask && controller.pendingTask.goal)}; said "${pushed.map((p) => p.s).join(' ').slice(0, 120)}"`);
  } catch (err) {
    check('talk live run', false, err.stack);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  for (const r of results) process.stdout.write(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? ` — ${r.detail}` : ''}\n`);
  const failed = results.filter((r) => !r.pass).length;
  process.stdout.write(`\n${results.length - failed}/${results.length} passed\n`);
  app.exit(failed ? 1 : 0);
});
