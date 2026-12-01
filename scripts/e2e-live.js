'use strict';
// Live end-to-end through the real Controller and provider. Uses your Claude/Codex sign-in.
//  1. Typed question WITHOUT your screen -> answer, history saved, stop cancels in-flight.
//  2. "Do it for me" on a full-screen test page (so only the test page is ever captured):
//     a randomly placed button and text box; Rey must click the button and type the text
//     with the real mouse/keyboard. The page reports what it actually received.
// Usage: node scripts/launch.js scripts/e2e-live.js [claude|codex] [--no-drive]
// Keep your hands off the mouse during part 2 (moving it stops Rey, by design).

const { app, BrowserWindow, screen } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Controller } = require('../src/main/controller');
const { Store } = require('../src/main/store');
const { Speech } = require('../src/main/speech');
const { VoicePacks } = require('../src/main/voice-packs');
const { HelperClient } = require('../src/main/helper-client');
const { Driver } = require('../src/main/driver');

const results = [];
const check = (name, pass, detail = '') => results.push({ name, pass: Boolean(pass), detail });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const FIXTURE = (bx, by, tx, ty) => `<!doctype html><html><body style="margin:0;background:#f4f6fb;font:18px Segoe UI">
<h1 style="margin:40px">Rey test page</h1>
<button id="b" style="position:absolute;left:${bx}%;top:${by}%;padding:18px 30px;font-size:20px;background:#2e9e62;color:#fff;border:0;border-radius:10px">Press me</button>
<input id="t" placeholder="Notes" style="position:absolute;left:${tx}%;top:${ty}%;width:320px;padding:12px;font-size:18px">
<p id="s" style="position:absolute;left:40px;bottom:40px">Button presses: <span id="n">0</span></p>
<script>window.presses=0;document.getElementById('b').onclick=()=>{window.presses++;document.getElementById('n').textContent=window.presses;};</script>
</body></html>`;

app.whenReady().then(async () => {
  const provider = process.argv.find((a) => a === 'claude' || a === 'codex') || 'claude';
  const drive = !process.argv.includes('--no-drive');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-e2e-'));
  const store = new Store(dir);
  store.updateSettings({ provider, speak: false });
  const packs = new VoicePacks(path.join(dir, 'packs'));
  const player = { play: async () => {}, stop: () => {} };
  const speech = new Speech({ tempDir: dir, getSettings: () => store.settings, packs, player, log: () => {} });
  const desktop = new HelperClient('desktop', { log: () => {} });
  const driver = new Driver({ desktop, log: (m) => process.stdout.write(`  ${m}\n`) });
  const cards = [];
  const islandMsgs = [];
  const controller = new Controller({
    store, speech, desktop, driver, workDir: dir, log: (m) => process.stdout.write(`  log: ${m}\n`),
    ui: {
      island: (ch, p) => islandMsgs.push({ ch, p }),
      card: (view, data) => {
        cards.push({ view, data });
        // Stand in for the user tapping Allow on the test page's own clicks/typing.
        if (view === 'approval') { process.stdout.write(`  allow: ${data.action.kind} ${data.action.target || data.action.text || ''}\n`); setImmediate(() => controller.resolveApproval(true)); }
      },
      hideCard: () => {}, overlay: () => {}, visual: () => {}, coverDisplay: () => {}, overlayInteractive: () => {},
    },
  });

  try {
    const t0 = Date.now();
    await controller.askTyped('In one short sentence: what is the capital of Bangladesh?', false);
    const reply = cards.filter((c) => c.view === 'reply' && c.data.reply).at(-1);
    check(`${provider} answers a typed question`, /dhaka/i.test(reply?.data.reply.speech || ''), `"${reply?.data.reply.speech}" in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    check('back to idle, history saved', controller.state === 'idle' && store.history.length === 1);

    const pending = controller.askTyped('Count slowly from 1 to 50, one number per line.', false);
    await wait(1500);
    controller.stopAll();
    await pending;
    check('stop cancels an in-flight question', controller.state === 'idle' && store.history.length === 1);

    // Only take the mouse when nobody is using it (checked for 5 s), so the test never
    // fights a person at the keyboard; moving the mouse during the test stops it by design.
    let mouseFree = false;
    if (drive) {
      const a = await desktop.request('cursor');
      await wait(5000);
      const b = await desktop.request('cursor');
      mouseFree = a.ok && b.ok && a.x === b.x && a.y === b.y;
      if (!mouseFree) check('Do it for me (skipped: the mouse is in use; re-run when idle)', true);
    }

    if (drive && mouseFree) {
      const display = screen.getPrimaryDisplay();
      const rnd = (a, b) => Math.round(a + Math.random() * (b - a));
      const fixture = new BrowserWindow({ ...display.bounds, frame: false, alwaysOnTop: true, show: false, webPreferences: { sandbox: true } });
      fixture.setAlwaysOnTop(true, 'screen-saver');
      await fixture.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(FIXTURE(rnd(10, 75), rnd(30, 70), rnd(10, 60), rnd(20, 80)))}`);
      fixture.show();
      fixture.focus();
      await wait(800);
      controller.pendingTask = { goal: 'On the Rey test page: click the green "Press me" button once, then click the Notes text box and type exactly: hello rey', display };
      const t1 = Date.now();
      await controller.startTask();
      const got = await fixture.webContents.executeJavaScript('({ presses: window.presses, text: document.getElementById("t").value })');
      const outcome = store.history.at(-1);
      check('Do it for me: clicked the randomly placed button', got.presses === 1, `presses=${got.presses}`);
      check('Do it for me: typed into the text box', got.text.trim().toLowerCase() === 'hello rey', `text="${got.text}"`);
      check('Do it for me: reported done', /^done/.test(outcome?.answer || ''), `${outcome?.answer} in ${((Date.now() - t1) / 1000).toFixed(0)} s`);
      fixture.destroy();
    }
  } catch (err) {
    check('e2e run', false, err.stack);
  }

  driver.dispose();
  speech.dispose();
  desktop.kill();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a helper may still hold the folder; harmless */ }
  for (const r of results) process.stdout.write(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? ` — ${r.detail}` : ''}\n`);
  const failed = results.filter((r) => !r.pass).length;
  process.stdout.write(`\n${results.length - failed}/${results.length} passed\n`);
  app.exit(failed ? 1 : 0);
});
