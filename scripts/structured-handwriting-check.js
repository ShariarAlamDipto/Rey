'use strict';
// Hidden synthetic overlay check. --live makes one text-only Codex request using sign-in.
// No real screen capture, microphone, speech engine, desktop helper or application bootstrap.
// Usage: node scripts/launch.js scripts/structured-handwriting-check.js [--live]
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { sanitizeReply } = require('../src/main/reply-schema');
const { askProvider } = require('../src/main/providers');
const { Controller } = require('../src/main/controller');

const out = path.resolve(__dirname, '../artifacts/handwriting/codex');
fs.mkdirSync(out, { recursive: true });
app.setPath('userData', path.join(out, 'isolated-user-data'));
app.disableHardwareAcceleration(); // deterministic offscreen SVG rendering; no GPU required
const live = process.argv.includes('--live');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rows = [];
const check = (name, passed, detail) => rows.push({ name, passed: Boolean(passed), detail });
const deadline = setTimeout(() => { console.error('Handwriting check timed out.'); app.exit(1); }, live ? 220000 : 20000);
let win, controller;

app.whenReady().then(async () => {
  try {
    const question = 'Solve 2x + 3 = 17 and write out the working on the screen, step by step.';
    let response;
    if (live) {
      fs.mkdirSync(path.join(out, 'work'), { recursive: true });
      response = await askProvider({ provider: 'codex', question, history: [], image: null, settings: {},
        cwd: path.join(out, 'work'), requireGrounding: false, observationId: 'text-only-handwriting-check' });
    } else {
      const mark = (text) => ({ kind: 'write', text, x: null, y: null, w: 0, h: 0, label: '', color: 'blue', points: [] });
      response = sanitizeReply({ beats: [
        { say: 'Subtract three.', marks: [mark('2x = 14')], focus: [] },
        { say: 'Divide by two.', marks: [mark('x = 7')], focus: [] },
      ], details: '', task: '', visual: { kind: 'none', title: '', objects: [] },
      observation: { status: 'notNeeded', entities: [], relations: [], unknowns: [] } });
    }
    check('provider response validates', response.ok, response.error || '');
    if (!response.ok) throw new Error(response.error);
    const writes = response.reply.annotations.filter((m) => m.kind === 'write');
    check('answer contains handwriting', writes.length > 0, writes.map((m) => m.text));
    check('correct answer written', writes.some((m) => /x\s*=\s*7\b/.test(m.text)), 'x = 7');
    check('writing does not authorize desktop actions', response.reply.task === '', response.reply.task);

    win = new BrowserWindow({ width: 1200, height: 800, useContentSize: true, show: false, frame: false,
      webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false,
        preload: path.resolve(__dirname, '../src/preload/overlay.js') } });
    win.webContents.setFrameRate(10);
    let frame = null;
    win.webContents.on('paint', (_event, _rect, image) => { frame = image; });
    const errors = [];
    win.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message); });
    await win.loadFile(path.resolve(__dirname, '../src/renderer/overlay/overlay.html'));
    // Finish animations for a deterministic image of the actual overlay page.
    await win.webContents.insertCSS('body{background:#e8edf5!important}.write-in{animation:none!important;stroke-dashoffset:0!important}');
    controller = new Controller({ store: { settings: {} }, log() {},
      ui: { coverDisplay() {}, island() {}, overlay: (channel, payload) => win.webContents.send(channel, payload) },
      speech: { speakBeats: async (beats, show) => { for (let i = 0; i < beats.length; i++) { show(i); await wait(60); } } },
    });
    controller.session = { display: { bounds: { x: 0, y: 0, width: 1200, height: 800 } }, region: null };
    await controller.playBeats(controller.session, response.reply.beats, true);
    win.webContents.invalidate();
    await wait(300);
    const rendered = await win.webContents.executeJavaScript(`({
      papers: document.querySelectorAll('#marks rect.paper').length,
      paths: document.querySelectorAll('#marks path.ink:not(.halo)').length,
      invalidPaths: [...document.querySelectorAll('#marks path')].some(p => /NaN|undefined|Infinity/.test(p.getAttribute('d')))
    })`);
    // A cold Electron launch can finish DOM work before its first offscreen frame arrives.
    for (let attempt = 0; (!frame || frame.isEmpty()) && attempt < 30; attempt++) { win.webContents.invalidate(); await wait(100); }
    check('actual overlay contains a writing card and pen strokes', rendered.papers > 0 && rendered.paths >= 10 && !rendered.invalidPaths, rendered);
    check('overlay has no renderer errors', errors.length === 0, errors);
    check('overlay renders a preview', frame && !frame.isEmpty());
    if (frame && !frame.isEmpty()) fs.writeFileSync(path.join(out, live ? 'live-overlay.png' : 'synthetic-overlay.png'), frame.toPNG());
    win.webContents.send('clear'); await wait(80);
    check('overlay clear removes handwriting', await win.webContents.executeJavaScript('document.querySelectorAll("#marks *").length === 0'));
  } catch (error) {
    check('check completes', false, error.message);
  } finally {
    clearTimeout(deadline);
    if (controller?.clearTimer) clearTimeout(controller.clearTimer);
    if (win && !win.isDestroyed()) win.destroy();
    const result = { passed: rows.every((r) => r.passed), live, provider: live ? 'codex' : 'synthetic',
      scope: 'Generated text only; no user screen/audio or desktop actions.', checks: rows };
    fs.writeFileSync(path.join(out, live ? 'live-results.json' : 'synthetic-results.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result, null, 2));
    app.exit(result.passed ? 0 : 1);
  }
});
