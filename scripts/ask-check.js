'use strict';
// Renders the Allow pop-up as Rey shows it, checks it cannot take keyboard focus, clicks
// Allow inside it, and saves a picture. Usage: node scripts/launch.js scripts/ask-check.js [out.png]
const { app, ipcMain } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAsk, placeAsk } = require('../src/main/windows');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { process.stdout.write('FAIL  timed out\n'); app.exit(1); }, 20000);

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const out = process.argv.find((a) => a.endsWith('.png')) || path.join(os.tmpdir(), 'rey-ask.png');
  const answers = [];
  ipcMain.on('ask:answer', (_e, ok) => answers.push(ok));
  const w = createAsk();
  w.setContentProtection(false);
  if (w.webContents.isLoading()) await new Promise((r) => w.webContents.once('did-finish-load', r));
  w.webContents.send('ask:show', { kind: 'approval', title: 'Allow Rey to click Press me button?', detail: 'Clicking the green button · Task: On the test page, press the button', allow: 'Allow', deny: 'Stop' });
  placeAsk(w);
  w.showInactive();
  await wait(700);
  fs.writeFileSync(out, (await w.webContents.capturePage()).toPNG());
  await w.webContents.executeJavaScript("document.getElementById('allowBtn').click(); document.getElementById('allowBtn').click();");
  await wait(200);
  const checks = [
    ['pop-up cannot take keyboard focus', !w.isFocusable()],
    ['sits at the bottom of the screen', w.getBounds().y > require('electron').screen.getPrimaryDisplay().workArea.height / 2],
    ['Allow sends exactly one answer (double click ignored)', answers.length === 1 && answers[0] === true],
  ];
  for (const [name, pass] of checks) process.stdout.write(`${pass ? 'PASS' : 'FAIL'}  ${name}\n`);
  process.stdout.write(`saved ${out}\n`);
  app.exit(checks.every(([, p]) => p) ? 0 : 1);
});
