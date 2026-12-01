'use strict';
// Real-app, real-mouse test: the apps under Rey's top dock (a browser's tabs and address bar)
// must get every click, whatever the dock is doing. A stand-in "browser bar" window is put
// under the dock and counts the clicks that reach it.
// Usage: stop your normal Rey, then  node scripts/launch.js scripts/dock-passthrough.js
const { app, BrowserWindow, screen } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'rey-dock-pass-')));
require('../src/main/main.js');
const { HelperClient } = require('../src/main/helper-client');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const byPage = (page) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().endsWith(page));

app.whenReady().then(async () => {
  await wait(4000);
  const island = byPage('island/island.html');
  if (!island) { process.stdout.write('FAIL  island window not found\n'); app.exit(1); return; }
  const display = screen.getPrimaryDisplay();
  const wa = display.workArea;
  const bar = new BrowserWindow({ x: wa.x, y: wa.y, width: wa.width, height: 140, frame: false, show: false, webPreferences: { sandbox: true } });
  await bar.loadURL('data:text/html,<body style="margin:0;background:%23345;height:100vh" onmousedown="window.n=(window.n||0)+1">');
  bar.setAlwaysOnTop(true, 'floating'); // above other apps, below Rey's dock (screen-saver level)
  bar.show();
  island.moveTop(); // Rey's dock floats above the browser, as in real use
  await wait(500);
  const desktop = new HelperClient('desktop', { log: () => {} });
  desktop.start();
  await wait(500);
  const phys = (x, y) => { const p = screen.dipToScreenPoint({ x, y }); return { x: Math.round(p.x), y: Math.round(p.y) }; };
  const count = () => bar.webContents.executeJavaScript('window.n || 0');
  const ib = island.getBounds();
  // Spots a person clicks in a browser's top bar, under or beside the dock (not on the pill).
  const spots = [[ib.x + ib.width / 2 - 150, ib.y + 20], [ib.x + ib.width / 2 + 160, ib.y + 40], [ib.x + ib.width / 2, ib.y + 90], [ib.x + 30, ib.y + 120]];
  const clickSpots = async () => {
    let got = 0;
    for (const [x, y] of spots) {
      const p = phys(x, y);
      await desktop.request('move', p); await wait(250); // a person's pointer arrives, then clicks
      const before = await count();
      await desktop.request('click', { ...p, button: 'left', count: 1 });
      await wait(250);
      const reached = (await count()) > before;
      if (reached) got += 1;
      if (process.env.DOCK_DEBUG) process.stdout.write(`   spot ${Math.round(x)},${Math.round(y)} reached=${reached} hovered=${await island.webContents.executeJavaScript('document.body.classList.contains("expanded")')}
`);
    }
    return got;
  };
  const rows = [];
  const row = async (label, setup) => { await setup(); rows.push([label, await clickSpots()]); };

  await row('0. control: dock hidden', async () => { island.hide(); await wait(300); });
  island.showInactive(); island.moveTop(); await wait(500);
  await row('A. dock tucked away (idle)', async () => {});
  await row('B. right after a reply (notice peek)', async () => {
    island.webContents.send('island:state', { state: 'idle', notice: 'Drag the figure to rotate it' });
    await wait(300);
  });
  await wait(4500);
  await row('C. a press on the dock whose release was lost', async () => {
    island.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(ib.width / 2), y: 8, button: 'left', clickCount: 1 });
    await wait(300);
  });
  await row('D. while Rey is thinking', async () => {
    island.webContents.send('island:state', { state: 'thinking' });
    await wait(300);
  });
  let fails = 0;
  for (const [label, got] of rows) {
    const ok = got === spots.length;
    fails += ok ? 0 : 1;
    process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(48)} ${got}/${spots.length} clicks reached the app below\n`);
  }
  desktop.kill();
  app.exit(fails ? 1 : 0);
});
