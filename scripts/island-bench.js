'use strict';
// Island render cost: sweeps a synthetic pointer across the expanded dock and reads Chromium's
// layout/style counters. Usage: node scripts/launch.js scripts/island-bench.js [srcRoot]
// No screen capture, mic or provider calls; one transparent window, closed at the end.
const { app, BrowserWindow } = require('electron');
const path = require('node:path');

const root = path.resolve(process.argv[2] || path.join(__dirname, '..', 'src'));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 560, height: 170, x: 40, y: 40, frame: false, transparent: true, show: true, focusable: false,
    webPreferences: { preload: path.join(root, 'preload', 'island.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  await win.loadFile(path.join(root, 'renderer', 'island', 'island.html'));
  const dbg = win.webContents.debugger; dbg.attach('1.3'); await dbg.sendCommand('Performance.enable');
  const metrics = async () => Object.fromEntries((await dbg.sendCommand('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  await win.webContents.executeJavaScript(`document.body.classList.add('expanded'); new Promise(r => setTimeout(r, 400))`);
  const before = await metrics();
  const frames = await win.webContents.executeJavaScript(`new Promise((done) => {
    const island = document.getElementById('island'); const r = island.getBoundingClientRect();
    const gaps = []; let last = performance.now(); const t0 = last; let x = r.left;
    function frame(now) { gaps.push(now - last); last = now;
      x += 6; if (x > r.right) x = r.left;
      island.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: 30, bubbles: true }));
      if (now - t0 < 3000) requestAnimationFrame(frame); else done(gaps); }
    requestAnimationFrame(frame); })`);
  const after = await metrics();
  const d = (k) => after[k] - before[k];
  const sorted = [...frames].sort((a, b) => a - b);
  console.log(JSON.stringify({ root: path.basename(path.dirname(root)) + '/' + path.basename(root), frames: frames.length,
    layouts: d('LayoutCount'), layoutsPerFrame: +(d('LayoutCount') / frames.length).toFixed(2), layoutMs: +(d('LayoutDuration') * 1000).toFixed(1),
    styleRecalcs: d('RecalcStyleCount'), styleMs: +(d('RecalcStyleDuration') * 1000).toFixed(1), scriptMs: +(d('ScriptDuration') * 1000).toFixed(1),
    p95FrameMs: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1), maxFrameMs: +sorted[sorted.length - 1].toFixed(1) }));
  win.destroy(); app.quit();
});
