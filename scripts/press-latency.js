'use strict';
// Real app, real Right Ctrl: how long from the key going down until the dock shows "listening",
// and whether the screenshot taken on each press freezes Rey's main process meanwhile.
// Usage: stop your normal Rey, then  node scripts/launch.js scripts/press-latency.js
const { app, BrowserWindow } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'rey-press-')));
const { Controller } = require('../src/main/controller');
const marks = {};
const stamp = (name) => { if (!marks[name]) marks[name] = Date.now(); };
for (const name of ['armTalk', 'beginTalk', 'endTalk', 'captureSession']) {
  const original = Controller.prototype[name];
  Controller.prototype[name] = function patched(...args) { stamp(name); return original.apply(this, args); };
}
const shots = [];
const capture = Controller.prototype.captureSession;
Controller.prototype.captureSession = async function timed(...args) {
  const t = Date.now(); const r = await capture.apply(this, args);
  shots.push({ ms: Date.now() - t, bytes: r.image ? r.image.length : 0, error: r.captureError });
  return r;
};
require('../src/main/main.js');

const RCTRL = 0xA3;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const byPage = (page) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().endsWith(page));

function hold(ms) {
  const k = (up) => `[K]::keybd_event(${RCTRL}, 0, ${1 | (up ? 2 : 0)}, [UIntPtr]::Zero)`;
  const ps = `Add-Type -Name K -Namespace '' -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);'; ${k(false)}; Start-Sleep -Milliseconds ${ms}; ${k(true)}`;
  const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
  return new Promise((r) => p.on('exit', r));
}

app.whenReady().then(async () => {
  await wait(5000);
  const island = byPage('island/island.html');
  // The dock reports when it first shows each state.
  await island.webContents.executeJavaScript(`window.__seen = {}; new MutationObserver(() => { const s = document.getElementById('island').dataset.state; if (!window.__seen[s]) window.__seen[s] = Date.now(); }).observe(document.getElementById('island'), { attributes: true, attributeFilter: ['data-state'] }); 1`);
  const runs = [];
  for (let i = 0; i < 3; i++) {
    for (const k of Object.keys(marks)) delete marks[k];
    await island.webContents.executeJavaScript('window.__seen = {}; 1');
    // Main-process stalls: a 5 ms ticker that records its worst late arrival.
    let last = Date.now(); let worst = 0;
    const ticker = setInterval(() => { const now = Date.now(); worst = Math.max(worst, now - last - 5); last = now; }, 5);
    await hold(1500);
    await wait(1500);
    clearInterval(ticker);
    const seen = await island.webContents.executeJavaScript('window.__seen');
    const t0 = marks.armTalk;
    if (process.env.PRESS_DEBUG) process.stdout.write(`marks ${JSON.stringify(marks)} seen ${JSON.stringify(seen)}
`);
    const shot = shots.at(-1) || {};
    runs.push({ shot: `${shot.ms} ms, ${shot.bytes} bytes${shot.error ? ` (${shot.error})` : ''}`, arm: 0, begin: marks.beginTalk - t0, listening: seen.listening - t0, release: marks.endTalk - t0, stall: worst });
    await wait(4000); // let the (empty) question settle
  }
  for (const r of runs) {
    process.stdout.write(`key down -> talk confirmed ${r.begin} ms, dock shows listening ${r.listening} ms; worst main-process stall ${r.stall} ms; screenshot ${r.shot}\n`);
  }
  app.exit(0);
});
