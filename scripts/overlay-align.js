'use strict';
// End-to-end alignment on THIS monitor (its real scaling): blue boxes at known places, the real
// capture -> screenshot pixels -> talk tag -> overlay path draws a circle on each box's
// center, then one real screenshot measures how far each drawn circle is from its box.
// Usage: node scripts/launch.js scripts/overlay-align.js   (takes over the screen ~3 s)
const { app, BrowserWindow, screen } = require('electron');
const { createOverlay, coverDisplay } = require('../src/main/windows');
const { captureDisplay } = require('../src/main/capture');
const { parseTalkReply, talkImageSize } = require('../src/main/talk-prompt');
const { annotationToOverlay } = require('../src/main/geometry');

const BOXES = [[0.08, 0.1], [0.5, 0.5], [0.9, 0.12], [0.15, 0.85], [0.85, 0.88], [0.33, 0.66]];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Centroid of pixels matching `test` within a square around (cx, cy) of a BGRA bitmap. */
function centroid(bmp, size, cx, cy, r, test) {
  let sx = 0; let sy = 0; let n = 0;
  for (let y = Math.max(0, Math.round(cy - r)); y < Math.min(size.height, cy + r); y++) {
    for (let x = Math.max(0, Math.round(cx - r)); x < Math.min(size.width, cx + r); x++) {
      const i = (y * size.width + x) * 4;
      if (test(bmp[i + 2], bmp[i + 1], bmp[i])) { sx += x; sy += y; n += 1; }
    }
  }
  return n ? { x: sx / n, y: sy / n, n } : null;
}

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  const b = display.bounds;
  const page = `<body style="margin:0;background:#fff">${BOXES.map(([x, y]) => `<div style="position:absolute;left:${x * b.width - 14}px;top:${y * b.height - 14}px;width:28px;height:28px;background:#0000ff"></div>`).join('')}</body>`;
  const fixture = new BrowserWindow({ ...b, frame: false, alwaysOnTop: true, show: false, skipTaskbar: true, enableLargerThanScreen: true, webPreferences: { sandbox: true } });
  fixture.setAlwaysOnTop(true, 'screen-saver');
  await fixture.loadURL(`data:text/html,${encodeURIComponent(page)}`);
  fixture.setBounds(b);
  fixture.showInactive();
  const overlay = createOverlay();
  overlay.setContentProtection(false); // so the final screenshot can see the drawn marks
  await new Promise((r) => overlay.webContents.once('did-finish-load', r));
  await wait(700);

  // 1. What Rey sends the model: the real capture at a computer-use size.
  const px = { width: Math.round(b.width * display.scaleFactor), height: Math.round(b.height * display.scaleFactor) };
  const shot = await captureDisplay(display, null, { exactSize: talkImageSize(px) });
  if (!shot.ok) { process.stdout.write(`capture failed: ${shot.error}\n`); app.exit(1); return; }
  const img = require('electron').nativeImage.createFromBuffer(shot.jpeg);
  const sbmp = img.toBitmap();
  // 2. A perfect model: finds each blue box in that image and answers with its pixel center.
  const isBlue = (r, g, bl) => bl > 180 && r < 90 && g < 90;
  const tags = BOXES.map(([x, y]) => {
    const c = centroid(sbmp, shot.size, x * shot.size.width, y * shot.size.height, 40, isBlue);
    return c ? `[CIRCLE:${Math.round(c.x)},${Math.round(c.y)},30,30]` : '';
  }).join(' ');
  // 3. Rey's real path: tag -> normalised mark -> overlay coordinates -> drawn on the overlay.
  const marks = parseTalkReply(`look. ${tags}`, shot.size).marks;
  coverDisplay(overlay, display);
  overlay.moveTop();
  // 4. One mark at a time (a lone mark has no numbered badge), measured on a full-resolution
  //    screenshot: red ring center vs blue box center.
  const isRed = (r, g, bl) => r > 200 && g < 120 && bl < 150;
  const rows = [];
  for (const [i, [x, y]] of BOXES.entries()) {
    const m = marks[i];
    if (!m) { rows.push({ at: `${Math.round(x * 100)}%,${Math.round(y * 100)}%`, off: null }); continue; }
    overlay.webContents.send('draw', { items: [{ ...annotationToOverlay(m, b, null), color: 'red' }], ttlMs: 20000 });
    await wait(900);
    const check = await captureDisplay(display, null, { exactSize: px });
    const cbmp = require('electron').nativeImage.createFromBuffer(check.jpeg).toBitmap();
    const k = check.size.width / b.width;
    const box = centroid(cbmp, check.size, x * check.size.width, y * check.size.height, 30 * k, isBlue);
    const ring = centroid(cbmp, check.size, x * check.size.width, y * check.size.height, 70 * k, isRed);
    rows.push({ at: `${Math.round(x * 100)}%,${Math.round(y * 100)}%`, off: box && ring ? Math.hypot(box.x - ring.x, box.y - ring.y) / k : null,
      d: box && ring ? `dx=${((ring.x - box.x) / k).toFixed(1)} dy=${((ring.y - box.y) / k).toFixed(1)}` : '' });
  }
  for (const r of rows) process.stdout.write(`${r.off !== null && r.off <= 6 ? 'PASS' : 'FAIL'}  box at ${r.at.padEnd(9)} mark centre off by ${r.off === null ? 'n/a' : `${r.off.toFixed(1)} px (${r.d})`}\n`);
  process.stdout.write(`display ${b.width}x${b.height} @${display.scaleFactor}x, model image ${shot.size.width}x${shot.size.height}; ${rows.filter((r) => r.off !== null && r.off <= 6).length}/${rows.length} aligned\n`);
  fixture.destroy();
  overlay.destroy();
  app.exit(0);
});
