'use strict';
// Real-app check of handwriting through the whole talk path (no model calls): boots the actual
// Rey with a throwaway profile and a fake Claude stream that always answers with WRITE/NOTE tags,
// then checks:
//   - a question that doesn't ask for writing gets NO writing on screen
//   - "…write it on the screen" writes transparent ink (no card) with a ✕ per block
//   - the overlay takes clicks only while the real pointer is on a ✕; a real click there closes
//     that block only, and afterwards the overlay is click-through again
// Usage: node scripts/launch.js scripts/handwriting-app.js   (stop your normal Rey first;
//        hands off the mouse for ~25 s)
const { app, BrowserWindow, screen } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const REPLY = [
  'First the cosine rule. [WRITE:700,120:AC^2 = 8^2 + 5^2 − 2(8)(5)cos 115°] ',
  'That adds up to about one twenty two point eight. [WRITE:AC^2 ≈ 122.8] ',
  'So AC is about eleven point one kilometres. [WRITE:AC ≈ 11.1 km] [NOTE:200,500:angle B = 115°]',
];
require('../src/main/providers/claude-stream').streamClaude = async ({ signal, onText }) => {
  for (const p of REPLY) { await wait(120); if (signal?.aborted) return { ok: false, error: 'cancelled' }; onText(p); }
  return { ok: true, text: REPLY.join(''), meta: {} };
};
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'rey-hw-app-')));
require('../src/main/main.js');
const { HelperClient } = require('../src/main/helper-client');

const byPage = (page) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().endsWith(page));
const rows = [];
const check = (label, ok, detail = '') => rows.push({ label, ok: Boolean(ok), detail });
const phys = (p) => { const s = screen.dipToScreenPoint(p); return { x: Math.round(s.x), y: Math.round(s.y) }; };

app.whenReady().then(async () => {
  await wait(4500);
  const card = byPage('card/card.html');
  const overlay = byPage('overlay/overlay.html');
  const errors = [];
  overlay.webContents.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); });
  const desktop = new HelperClient('desktop', { log: () => {} });
  desktop.start();
  const count = (sel) => overlay.webContents.executeJavaScript(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  await card.webContents.executeJavaScript("rey.setSettings({ speak: false, provider: 'claude', fastTalk: true })");
  // Rey writes on the display under the mouse: park the pointer on the main display.
  const main = screen.getPrimaryDisplay().bounds;
  await desktop.request('move', phys({ x: main.x + main.width * 0.3, y: main.y + main.height * 0.8 }));
  await wait(300);

  // 1. Not asked to write: the model's WRITE tags are ignored.
  await card.webContents.executeJavaScript("rey.askText('solve part a', true)");
  await wait(2500);
  check('not asked to write: nothing written on screen', (await count('g.writing')) === 0, `${await count('g.writing')} blocks`);
  const plainDetails = await card.webContents.executeJavaScript("document.getElementById('replyDetails')?.textContent || ''");
  check('…and nothing listed as written in the reply card', plainDetails === '', JSON.stringify(plainDetails));

  // 2. Asked: transparent writing with a close button per block.
  await card.webContents.executeJavaScript("rey.askText('solve part a and write it on screen', true)");
  await wait(6000);
  const hw = await overlay.webContents.executeJavaScript(`({
    blocks: document.querySelectorAll('g.writing').length, closes: document.querySelectorAll('g.writing g.close').length,
    cards: document.querySelectorAll('g.writing rect, rect.paper').length, ink: document.querySelectorAll('g.writing path.ink:not(.halo)').length,
  })`);
  check('"write it on screen": working + note written, transparent (no card)', hw.blocks === 2 && hw.cards === 0 && hw.ink > 40, JSON.stringify(hw));
  check('each block has a ✕ to close it', hw.closes === 2, `${hw.closes} buttons`);
  const details = await card.webContents.executeJavaScript("document.getElementById('replyDetails')?.textContent || ''");
  check('the reply card lists what was written', /AC ≈ 11\.1 km/.test(details), JSON.stringify(details));
  const shot = path.join(__dirname, '..', 'artifacts', 'handwriting', 'app-overlay.png');
  overlay.setContentProtection(false);
  fs.mkdirSync(path.dirname(shot), { recursive: true });
  fs.writeFileSync(shot, (await overlay.webContents.capturePage()).toPNG());

  // 3. A real click on the working's ✕: move there like a person, pause, click. Every switch
  //    between click-through and click-taking is recorded: the overlay may take clicks only
  //    while the pointer is on a ✕, and must be click-through again as soon as it leaves.
  const switches = [];
  const setIgnore = overlay.setIgnoreMouseEvents.bind(overlay);
  overlay.setIgnoreMouseEvents = (ignore, opts) => { switches.push(ignore ? 'through' : 'takes'); return setIgnore(ignore, opts); };
  const ob = overlay.getBounds();
  const btn = await overlay.webContents.executeJavaScript("(() => { const r = document.querySelector('g.writing g.close').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
  const at = phys({ x: ob.x + btn.x, y: ob.y + btn.y });
  await desktop.request('move', phys({ x: ob.x + btn.x - 200, y: ob.y + btn.y + 200 })); // somewhere else first
  await wait(300);
  const before = switches.slice();
  await desktop.request('move', at); // a real pointer move, like a hand reaching for the button
  await wait(400);
  const onButton = switches.slice();
  await desktop.request('click', { ...at, button: 'left', count: 1 });
  await wait(600);
  const left = await overlay.webContents.executeJavaScript("[...document.querySelectorAll('g.writing')].map((g) => g.dataset.writing)");
  check('away from a ✕ the overlay stays click-through', before.length === 0, JSON.stringify(before));
  check('on a ✕ the overlay takes the click', onButton.at(-1) === 'takes', JSON.stringify(onButton));
  check('a real click on the ✕ closes that writing, the note stays', left.length === 1 && left[0].startsWith('note-'), JSON.stringify(left));

  // 4. Once that ✕ is gone the overlay is click-through again, even with the pointer still there.
  await desktop.request('move', phys({ x: ob.x + 420, y: ob.y + 380 }));
  await wait(300);
  check('after closing, clicks pass through the overlay again', switches.at(-1) === 'through', JSON.stringify(switches));
  overlay.setIgnoreMouseEvents = setIgnore;

  await card.webContents.executeJavaScript('rey.stop()');
  await wait(600);
  check('Stop clears all writing', (await count('#marks *')) === 0);
  check('no overlay errors', errors.length === 0, errors.join(' | '));
  for (const r of rows) process.stdout.write(`${r.ok ? 'PASS' : 'FAIL'}  ${r.label.padEnd(66)} ${r.detail}\n`);
  process.stdout.write(`${rows.filter((r) => r.ok).length}/${rows.length} passed  (overlay picture: ${shot})\n`);
  desktop.kill();
  app.exit(0);
});
