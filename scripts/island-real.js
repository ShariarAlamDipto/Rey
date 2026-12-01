'use strict';
// Real-app, real-mouse test of the island's buttons AFTER they have been used: boots the
// actual Rey (main.js, every window and handler) with a throwaway profile, then clicks
// through sequences a person does (type, menu, capture, mic tap-tap, tap) and checks after
// every click that it arrived and that Rey reacted. Stop your normal Rey first.
// Usage: node scripts/launch.js scripts/island-real.js   (hands off the mouse for ~60 s)
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'rey-island-real-')));
require('../src/main/main.js');
const { HelperClient } = require('../src/main/helper-client');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const seen = [];
for (const ch of ['island:type', 'island:more', 'island:capture', 'island:tap', 'talk:start', 'talk:end', 'region:done', 'region:cancel']) ipcMain.on(ch, () => seen.push(ch));

const byPage = (page) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().endsWith(page));

app.whenReady().then(async () => {
  await wait(4000); // boot: windows, status, helpers
  const island = byPage('island/island.html');
  const card = byPage('card/card.html');
  const overlay = byPage('overlay/overlay.html');
  if (!island) { process.stdout.write('FAIL  island window not found\n'); app.exit(1); return; }
  const display = screen.getPrimaryDisplay();
  // The dock stays where Rey pins it (the top edge), as a person sees it.
  const desktop = new HelperClient('desktop', { log: () => {} });
  desktop.start();
  await wait(500);
  const measure = () => island.webContents.executeJavaScript(`Object.fromEntries([...document.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return [b.id, [r.left + r.width / 2, r.top + r.height / 2]]; }).concat([['body', (() => { const r = document.querySelector('.orb').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()]]))`);
  const phys = (x, y) => { const p = screen.dipToScreenPoint({ x, y }); return { x: Math.round(p.x), y: Math.round(p.y) }; };
  let centres = await measure();
  // The dock is tucked into a pill on the top edge and drops down on hover, as for a person:
  // move the real cursor onto the pill, wait for the dock, then measure where the buttons are.
  const reveal = async () => {
    const b = island.getBounds();
    await desktop.request('move', phys(b.x + b.width / 2, b.y + 12));
    await wait(700);
    centres = await measure();
  };
  const at = (id) => { const b = island.getBounds(); return phys(b.x + centres[id][0], b.y + centres[id][1]); };
  const click = async (p) => { await desktop.request('click', { ...p, button: 'left', count: 1 }); await wait(700); };
  const state = async () => ({
    card: card && card.isVisible() ? await card.webContents.executeJavaScript('(document.querySelector(".view:not([hidden])")||{}).id || "?"') : 'hidden',
    overlayClicks: overlay ? !overlay.isVisible() || 'ignored' : '?',
    island: await island.webContents.executeJavaScript('document.getElementById("island").dataset.state + " | " + document.getElementById("sub").textContent'),
  });
  const rows = [];
  const step = async (label, id, expect, check = () => true) => {
    const before = seen.length;
    if (id !== 'screen') await reveal();
    await click(id === 'screen' ? phys(display.bounds.x + display.bounds.width * 0.6, display.bounds.y + display.bounds.height * 0.55) : at(id));
    const got = seen.slice(before);
    const st = await state();
    const ok = (!expect || got.includes(expect)) && check(st);
    rows.push({ ok, label, got: got.join(',') || '(nothing arrived)', st });
  };

  if (process.argv.includes('--allow-popup')) {
    // The Allow pop-up: created on demand, a real click on Stop declines, then it is released.
    const idle = BrowserWindow.getAllWindows().length;
    await card.webContents.executeJavaScript("rey.setSettings({ speak: false }).then(() => rey.askText('open terminal', false))");
    await wait(2500);
    const ask = byPage('ask/ask.html');
    rows.push({ ok: Boolean(ask && ask.isVisible()), label: 'A. "open terminal" shows the pop-up', got: ask ? JSON.stringify(ask.getBounds()) : 'no pop-up', st: await state() });
    if (ask) {
      const r = await ask.webContents.executeJavaScript("(() => { const b = document.getElementById('denyBtn').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()");
      const b = ask.getBounds();
      await click(phys(b.x + r[0], b.y + r[1]));
      await wait(800);
    }
    const st = await state();
    rows.push({ ok: /did not open/i.test(st.island), label: 'B. real click on Stop declines', got: '', st });
    rows.push({ ok: !byPage('ask/ask.html') && BrowserWindow.getAllWindows().length === idle, label: 'C. pop-up window released afterwards', got: `windows ${BrowserWindow.getAllWindows().length} (idle ${idle})`, st });
    for (const row of rows) process.stdout.write(`${row.ok ? 'PASS' : 'FAIL'}  ${row.label.padEnd(40)} ${row.got}  island: ${row.st.island}
`);
    desktop.kill(); app.exit(0); return;
  }
  if (process.argv.includes('--cancel')) {
    // Cancelling a capture: Esc, then switching away (blur), each followed by a normal click.
    const errors = [];
    process.on('uncaughtException', (err) => errors.push(err.stack || String(err)));
    process.on('unhandledRejection', (err) => errors.push(`unhandled rejection: ${err && err.stack || err}`));
    await step('A. 📷 capture', 'captureBtn', 'island:capture');
    await desktop.request('keys', { vks: [0x1b] });
    await wait(800);
    rows.push({ ok: seen.includes('region:cancel'), label: 'B. Esc cancels', got: seen.slice(-2).join(','), st: await state() });
    await step('C. ⋯ after cancel', 'moreBtn', 'island:more');
    await step('D. 📷 capture again', 'captureBtn', 'island:capture');
    await desktop.request('keys', { vks: [0x12, 0x09] }); // Alt+Tab away: the overlay loses focus
    await wait(1200);
    rows.push({ ok: true, label: 'E. switch away (blur)', got: seen.slice(-2).join(','), st: await state() });
    await step('F. ⌨ after that', 'typeBtn', 'island:type');
    for (const r of rows) process.stdout.write(`${r.ok ? 'PASS' : 'FAIL'}  ${r.label.padEnd(30)} got: ${r.got.padEnd(28)} island: ${r.st.island}
`);
    process.stdout.write(`uncaught errors: ${errors.length ? errors.join('\n---\n') : 'none'}\n`);
    desktop.kill(); app.exit(0); return;
  }
  if (process.argv.includes('--focus-only')) {
    // Hypothesis check: focusing a card that is already showing but inactive.
    card.setBounds({ x: display.workArea.x + 520, y: display.workArea.y + 300, width: 440, height: 220 });
    card.showInactive();
    await wait(400);
    await step('A. ⋯ with card shown inactive', 'moreBtn', 'island:more');
    if (!card.isVisible()) card.showInactive();
    card.focus();
    await wait(400);
    await step('B. ⋯ after card.focus()', 'moreBtn', 'island:more');
    await step('C. ⌨ after that', 'typeBtn', 'island:type');
    for (const r of rows) process.stdout.write(`${r.ok ? 'PASS' : 'FAIL'}  ${r.label.padEnd(44)} got: ${r.got}
`);
    desktop.kill(); app.exit(0); return;
  }
  if (process.argv.includes('--toggle-only')) {
    // Hypothesis check: only what region selection does to the overlay, no capture at all.
    overlay.showInactive(); overlay.setIgnoreMouseEvents(false); overlay.setFocusable(true); overlay.focus();
    await wait(500);
    overlay.setIgnoreMouseEvents(true); overlay.setFocusable(false);
    await wait(300);
    await step('A. ⌨ after overlay focus toggle', 'typeBtn', 'island:type');
    await step('B. ⋯ after overlay focus toggle', 'moreBtn', 'island:more');
    await step('C. ⋯ again', 'moreBtn', 'island:more');
    for (const r of rows) process.stdout.write(`${r.ok ? 'PASS' : 'FAIL'}  ${r.label.padEnd(44)} got: ${r.got}
`);
    desktop.kill(); app.exit(0); return;
  }
  await step('1. ⌨ type', 'typeBtn', 'island:type', (s) => s.card === 'view-composer');
  await step('2. ⌨ type again', 'typeBtn', 'island:type', (s) => s.card === 'view-composer');
  await step('3. ⋯ menu', 'moreBtn', 'island:more', (s) => s.card === 'view-home');
  await step('4. ⋯ menu again (closes)', 'moreBtn', 'island:more', (s) => s.card === 'hidden');
  await step('5. 📷 capture', 'captureBtn', 'island:capture');
  await step('6. click the screen (whole-screen capture)', 'screen', 'region:done', (s) => s.card === 'view-composer');
  await step('7. ⌨ after capture', 'typeBtn', 'island:type', (s) => s.card === 'view-composer');
  await step('8. ⋯ after capture', 'moreBtn', 'island:more', (s) => s.card === 'view-home');
  if (process.argv.includes('--diagnose') && !rows.at(-1).ok) {
    await island.webContents.executeJavaScript("window.__ev = []; for (const t of ['pointerdown','pointerup','click','mousedown']) window.addEventListener(t, (e) => window.__ev.push(t + ':' + (e.target.id || e.target.className)), true); 1");
    await reveal();
    await click(at('moreBtn'));
    process.stdout.write(`  island page saw: ${JSON.stringify(await island.webContents.executeJavaScript('window.__ev'))}
`);
    for (const w of BrowserWindow.getAllWindows().filter((x) => x.isVisible())) process.stdout.write(`  visible: ${w.webContents.getURL().split('/renderer/')[1]} ${JSON.stringify(w.getBounds())} focused=${w.isFocused()}
`);
    const tries = [
      ['island.moveTop()', () => island.moveTop()],
      ['overlay.setIgnoreMouseEvents(true)', () => overlay.setIgnoreMouseEvents(true)],
      ['overlay.hide()', () => overlay.hide()],
      ['card.blur()', () => card.blur()],
    ];
    for (const [name, fix] of tries) {
      fix();
      await wait(300);
      await step(`   retry ⋯ after ${name}`, 'moreBtn', 'island:more');
      if (rows.at(-1).ok) break;
    }
  }
  await step('9. 🎤 tap (starts listening)', 'micBtn', 'talk:start');
  await step('10. 🎤 tap again (sends)', 'micBtn', 'talk:end');
  await wait(2500);
  await step('11. ⌨ after talking', 'typeBtn', 'island:type', (s) => s.card === 'view-composer');
  await step('12. tap the island', 'body', 'island:tap');
  await step('13. 📷 capture again', 'captureBtn', 'island:capture');
  await step('14. click the screen again', 'screen', 'region:done');
  await step('15. ⋯ menu at the end', 'moreBtn', 'island:more');

  for (const r of rows) process.stdout.write(`${r.ok ? 'PASS' : 'FAIL'}  ${r.label.padEnd(44)} got: ${r.got.padEnd(22)} card: ${r.st.card.padEnd(14)} island: ${r.st.island}\n`);
  process.stdout.write(`${rows.filter((r) => r.ok).length}/${rows.length} passed\n`);
  desktop.kill();
  app.exit(0);
});
