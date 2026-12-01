'use strict';
// Real-mouse test of the island's buttons: moves and clicks the actual cursor (SendInput) on
// each button of a real island window, and counts what reaches the main process.
// Scenarios: island alone; full-screen overlay above it (buddy/drawings); card open with focus.
// Usage: node scripts/launch.js scripts/island-click.js   (hands off the mouse for ~40 s)
const { app, ipcMain, screen } = require('electron');
const { createIsland, createOverlay, coverDisplay, createCard } = require('../src/main/windows');
const { HelperClient } = require('../src/main/helper-client');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const CHANNELS = ['island:type', 'island:more', 'island:menu', 'island:tap', 'talk:start', 'talk:end', 'app:quit', 'island:capture'];
const BUTTONS = [['micBtn', 'talk:end'], ['typeBtn', 'island:type'], ['captureBtn', 'island:capture'], ['moreBtn', 'island:more'], ['quitBtn', 'app:quit']];
const TRIES = 4;

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const counts = Object.fromEntries(CHANNELS.map((c) => [c, 0]));
  for (const ch of CHANNELS) ipcMain.on(ch, () => { counts[ch] += 1; });
  const desktop = new HelperClient('desktop', { log: () => {} });
  desktop.start();
  const display = screen.getPrimaryDisplay();
  const island = createIsland({ x: display.workArea.x + 60, y: display.workArea.y + 380 });
  await new Promise((r) => island.webContents.once('did-finish-load', r));
  await wait(600);
  const overlay = createOverlay();
  await new Promise((r) => overlay.webContents.once('did-finish-load', r));
  const card = createCard();
  await new Promise((r) => card.webContents.once('did-finish-load', r));

  const rects = await island.webContents.executeJavaScript(`Object.fromEntries([...document.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return [b.id, { x: r.left + r.width / 2, y: r.top + r.height / 2 }]; }))`);
  const results = [];
  const clickAll = async (scenario) => {
    for (const [id, channel] of BUTTONS) {
      if (!rects[id]) { results.push({ scenario, id, got: 'missing', of: TRIES }); continue; }
      const b = island.getBounds();
      const p = screen.dipToScreenPoint({ x: b.x + rects[id].x, y: b.y + rects[id].y });
      const before = counts[channel];
      for (let i = 0; i < TRIES; i++) {
        // The mic is press-and-hold: a press+release at the same point (drag of zero length).
        if (id === 'micBtn') await desktop.request('drag', { x: Math.round(p.x), y: Math.round(p.y), x2: Math.round(p.x), y2: Math.round(p.y) });
        else await desktop.request('click', { x: Math.round(p.x), y: Math.round(p.y), button: 'left', count: 1 });
        await wait(350);
      }
      // 🎤 quick press = tap: the first tap starts listening and the second sends, so TRIES taps send TRIES/2 times.
      const expected = id === 'micBtn' ? TRIES / 2 : TRIES;
      results.push({ scenario, id, got: counts[channel] - before, of: expected });
    }
  };

  await clickAll('island alone');
  coverDisplay(overlay, display);
  overlay.moveTop(); // the overlay was shown after the island, as when Rey draws or the buddy appears
  await wait(300);
  await clickAll('overlay shown above');
  island.moveTop();
  await wait(300);
  await clickAll('overlay + island.moveTop()');
  card.setBounds({ x: display.workArea.x + 400, y: display.workArea.y + 200, width: 440, height: 300 });
  card.show();
  card.focus();
  await wait(400);
  await clickAll('card open with focus');

  for (const r of results) process.stdout.write(`${r.got === r.of ? 'PASS' : 'FAIL'}  ${r.scenario.padEnd(28)} ${r.id.padEnd(11)} ${r.got}/${r.of}\n`);
  process.stdout.write(`${results.filter((r) => r.got === r.of).length}/${results.length} passed\n`);
  desktop.kill();
  app.exit(0);
});
