'use strict';
// Re-renders figures saved by figure-bench.js in the real visual card, in sequence (no model
// calls), so view/camera/label changes can be checked for free.
// Usage: node scripts/launch.js scripts/figure-render.js
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createVisual } = require('../src/main/windows');
const { checkFigure, checkSummary } = require('../src/main/figure-check');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = process.env.FIGURE_DIR || path.join(__dirname, '..', 'artifacts', 'figure-bench'); // FIGURE_DIR: render another folder

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const win = createVisual();
  win.setContentProtection(false);
  win.setBounds({ x: 40, y: 40, width: 640, height: 600 });
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) errors.push(msg); });
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('-figure.json'))) {
    const figure = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const report = checkFigure(figure);
    win.webContents.send('visual:show', { visual: { kind: 'figure', title: figure.title, figure, checks: report.checks, summary: checkSummary(report, figure) }, canUndo: false });
    win.showInactive();
    await wait(900);
    const out = path.join(dir, file.replace('.json', '-view.png'));
    fs.writeFileSync(out, (await win.webContents.capturePage()).toPNG());
    process.stdout.write(`rendered ${out}\n`);
    // Each mark-scheme step as Rey speaks it: the camera glides to that step's parts.
    for (const [i, step] of (figure.solution || []).entries()) {
      win.webContents.send('visual:focus', step.focus);
      await wait(900);
      const stepOut = path.join(dir, file.replace('.json', `-step${i + 1}.png`));
      fs.writeFileSync(stepOut, (await win.webContents.capturePage()).toPNG());
      process.stdout.write(`rendered ${stepOut}\n`);
    }
  }
  process.stdout.write(`renderer errors: ${JSON.stringify(errors)}\n`);
  app.exit(errors.length ? 1 : 0);
});
