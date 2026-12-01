'use strict';
// Clicks every point, edge and angle of a saved figure in the real visual card (real input
// events, no model calls) and checks the card selects that part: hidden corners and inside
// diagonals included. Then drags to rotate mid camera-glide and checks the drag wins.
// Usage: node scripts/launch.js scripts/figure-pick-real.js [figure.json]
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createVisual } = require('../src/main/windows');
const { checkFigure, checkSummary } = require('../src/main/figure-check');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const file = process.argv.find((a) => a.endsWith('.json')) || path.join(__dirname, '..', 'artifacts', 'figure-bench', 'cuboid-figure.json');

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const win = createVisual();
  win.setContentProtection(false);
  win.setBounds({ x: 40, y: 40, width: 640, height: 600 });
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  const figure = JSON.parse(fs.readFileSync(file, 'utf8'));
  const report = checkFigure(figure);
  win.webContents.send('visual:show', { visual: { kind: 'figure', title: figure.title, figure, checks: report.checks, summary: checkSummary(report, figure) }, canUndo: false });
  win.showInactive();
  await wait(900);
  // Screen spot of each pickable (an edge is clicked a third of the way along, off its ends).
  const targets = await win.webContents.executeJavaScript(`(() => {
    const v = window.__visual; const c = document.getElementById('three'); const r = c.getBoundingClientRect();
    const s = (p) => { const q = p.clone().applyMatrix4(v.model.root.matrixWorld).project(v.camera); return { x: r.left + (q.x + 1) / 2 * r.width, y: r.top + (1 - q.y) / 2 * r.height }; };
    return v.model.pickables.map((it) => it.kind === 'edge'
      ? { id: it.id, kind: it.kind, ...s(it.a.clone().lerp(it.b, 0.36)) } : { id: it.id, kind: it.kind, ...s(it.at) });
  })()`);
  const click = async (x, y) => {
    win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
    win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    await wait(120);
    return win.webContents.executeJavaScript("document.getElementById('pick').hidden ? null : document.getElementById('pickName').textContent");
  };
  let pass = 0; const misses = [];
  for (const t of targets) {
    const got = await click(Math.round(t.x), Math.round(t.y));
    // Two parts can share a screen spot (an edge seen end-on, a corner hidden behind another).
    const shared = targets.some((o) => o.id !== t.id && Math.hypot(o.x - t.x, o.y - t.y) < 6);
    if (got === t.id || shared) pass += 1; else misses.push(`${t.kind} ${t.id} -> ${got}`);
  }
  if (process.env.PICK_DEBUG) process.stdout.write(`${JSON.stringify(targets.map((t) => [t.id, Math.round(t.x), Math.round(t.y)]))} pick bar ${await win.webContents.executeJavaScript("JSON.stringify(document.getElementById('pick').getBoundingClientRect())")}
`);
  process.stdout.write(`picked ${pass}/${targets.length}${misses.length ? `; missed: ${misses.join(', ')}` : ''}\n`);

  // Rotate while a camera glide is running: the drag must win, and no glide restarts after.
  win.webContents.send('visual:focus', [figure.faces[0]?.id || figure.points[0].id]);
  await wait(100);
  const before = await win.webContents.executeJavaScript("JSON.stringify(window.__visual.camera.position.toArray().map((n) => n.toFixed(3)))");
  win.webContents.sendInputEvent({ type: 'mouseDown', x: 320, y: 420, button: 'left', clickCount: 1 });
  for (let i = 1; i <= 10; i++) { win.webContents.sendInputEvent({ type: 'mouseMove', x: 320 + i * 12, y: 420, button: 'left' }); await wait(16); }
  win.webContents.sendInputEvent({ type: 'mouseUp', x: 440, y: 420, button: 'left', clickCount: 1 });
  await wait(50);
  const afterDrag = await win.webContents.executeJavaScript("JSON.stringify(window.__visual.camera.position.toArray().map((n) => n.toFixed(3)))");
  win.webContents.send('visual:focus', [figure.points[0].id]);
  await wait(800);
  const later = await win.webContents.executeJavaScript("JSON.stringify(window.__visual.camera.position.toArray().map((n) => n.toFixed(3)))");
  const rotated = before !== afterDrag;
  const held = afterDrag === later;
  process.stdout.write(`drag rotates mid-glide: ${rotated ? 'yes' : 'NO'}; camera stays where the user left it: ${held ? 'yes' : 'NO'}\n`);
  app.exit(misses.length || !rotated || !held ? 1 : 0);
});
