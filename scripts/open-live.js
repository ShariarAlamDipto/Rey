'use strict';
// Live check of opening websites/apps through the real Controller and Driver.
//  1. "Okay, open YouTube." is done locally (no model call) and opens the right address.
//  2. "open terminal" (a system tool) waits for Allow; declining opens nothing.
//  3. "Do it for me" with Claude: "Open YouTube and search for lofi music" in the real browser.
//     Skipped if the mouse is in use (moving it stops Rey, by design).
// Usage: node scripts/launch.js scripts/open-live.js [--no-drive]
const { app, screen, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Controller } = require('../src/main/controller');
const { Store } = require('../src/main/store');
const { HelperClient } = require('../src/main/helper-client');
const { Driver } = require('../src/main/driver');
const { AppLauncher } = require('../src/main/app-launcher');

const results = [];
const check = (name, pass, detail = '') => results.push({ name, pass: Boolean(pass), detail });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-open-'));
  const store = new Store(dir);
  store.updateSettings({ provider: 'claude', speak: false });
  const log = (m) => process.stdout.write(`  log: ${m}\n`);
  const desktop = new HelperClient('desktop', { log: () => {} });
  const launcher = new AppLauncher({ log });
  await launcher.refresh();
  const opened = [];
  const launched = [];
  const fakeOpen = async (url) => { opened.push(url); };
  const fakeLauncher = { find: (q) => launcher.find(q), launch: async (a) => { launched.push(a.name); return { ok: true, name: a.name }; } };
  const cards = [];
  const notices = [];
  const speech = { stop() {}, speak() {}, speakBeats: async () => {}, speakStream: () => ({ push() {}, end() {}, done: Promise.resolve() }) };
  let ctl = null;
  const make = (deps) => (ctl = new Controller({
    store, speech, desktop, workDir: dir, log, online: { blocked: null },
    ui: {
      island: (ch, p) => { if (ch === 'island:state' && p.notice) notices.push(p.notice); },
      card: (view, data) => {
        cards.push({ view, data });
        // The harness never taps Allow for a real-desktop click/type: report and decline.
        if (view === 'approval' && deps.driver.running) { process.stdout.write(`  approval asked: ${JSON.stringify(data.action)}\n`); setImmediate(() => ctl.resolveApproval(false)); }
      },
      hideCard() {}, overlay() {}, visual() {}, coverDisplay() {}, overlayInteractive() {}, buddy() {},
    },
    ...deps,
  }));
  const session = () => ({ id: 's', purpose: 'ask', display: screen.getPrimaryDisplay(), cursor: null, region: null, image: null, at: Date.now() });

  try {
    const c = make({ launcher: fakeLauncher, openExternal: fakeOpen, driver: { running: false, stop() {} } });
    c.session = session();
    let t = Date.now();
    await c.respond('Okay, open YouTube.', { spoken: true });
    check('"Okay, open YouTube." opens youtube.com locally', opened[0] === 'https://www.youtube.com' && !cards.some((x) => x.data.pending), `${Date.now() - t} ms, notice "${notices.at(-1)}"`);
    t = Date.now();
    await c.respond('launch spotify', { spoken: true });
    check('"launch spotify" starts the Spotify app', launched[0] === 'Spotify', `${Date.now() - t} ms`);
    await c.respond('search youtube for lofi music', { spoken: true });
    check('"search youtube for lofi music" opens the results page', opened[1] === 'https://www.youtube.com/results?search_query=lofi%20music');

    const pending = c.respond('open terminal', { spoken: true });
    await wait(200);
    const asked = cards.at(-1);
    check('"open terminal" asks for Allow first', asked.view === 'approval' && asked.data.action.kind === 'open_app' && launched.length === 1, asked.data.action.app);
    c.resolveApproval(false);
    await pending;
    check('declining opens nothing', launched.length === 1, notices.at(-1));

    if (!process.argv.includes('--no-drive')) {
      const a = await desktop.request('cursor');
      await wait(4000);
      const b = await desktop.request('cursor');
      if (!(a.ok && b.ok && a.x === b.x && a.y === b.y)) check('do-it-for-me browser task (skipped: mouse in use)', true);
      else {
        const realOpened = [];
        const realOpen = (url) => { realOpened.push(url); return shell.openExternal(url); };
        const driver = new Driver({ desktop, log: (m) => process.stdout.write(`  ${m}\n`), launcher, openExternal: realOpen });
        const d = make({ launcher, openExternal: realOpen, driver });
        d.pendingTask = { goal: 'Open YouTube and search for lofi music', display: screen.getPrimaryDisplay() };
        t = Date.now();
        await d.startTask();
        const hist = store.history.at(-1);
        check('do-it-for-me: Claude opens the YouTube search in the browser', /youtube\.com\/results\?search_query=lofi/i.test(realOpened.join(' ')) && /^done/.test(hist.answer),
          `${((Date.now() - t) / 1000).toFixed(1)} s, opened ${JSON.stringify(realOpened)}, result "${hist.answer}"`);
      }
    }
  } catch (e) {
    check('no crash', false, e.stack);
  }
  for (const r of results) process.stdout.write(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  — ${r.detail}` : ''}\n`);
  process.stdout.write(`${results.filter((r) => r.pass).length}/${results.length} passed\n`);
  desktop.kill();
  app.exit(results.every((r) => r.pass) ? 0 : 1);
});
