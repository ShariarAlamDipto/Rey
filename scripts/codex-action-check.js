'use strict';
// Ask for one proposal on a generated image. Never import or invoke the desktop executor.
const fs = require('node:fs');
const path = require('node:path');
const { makeImage } = require('./live-check');
const { askNextAction } = require('../src/main/providers');
const root = path.resolve(__dirname, '../artifacts/codex');
fs.mkdirSync(root, { recursive: true });
(async () => {
  const dir = fs.mkdtempSync(path.join(root, 'action-'));
  try {
    const image = path.join(dir, 'synthetic.jpg'); makeImage('TEST42', image);
    const start = Date.now();
    const result = await askNextAction({ provider: 'codex', goal: 'Click the green Save button.', steps: [], stepNumber: 1, maxSteps: 25,
      jpeg: fs.readFileSync(image), imageSize: { width: 800, height: 500 }, settings: {}, cwd: dir });
    const action = result.step?.action;
    const pass = result.ok && result.step.status === 'continue' && action?.kind === 'click'
      && Math.abs(action.x - 0.7625) < 0.08 && Math.abs(action.y - 0.73) < 0.08;
    const summary = { passed: Boolean(pass), ms: Date.now() - start, result, desktopActionsExecuted: 0 };
    fs.writeFileSync(path.join(root, 'action-proposal-result.json'), JSON.stringify(summary, null, 2) + '\n');
    console.log(JSON.stringify(summary, null, 2)); process.exitCode = pass ? 0 : 1;
  } finally { if (path.dirname(dir) === root) fs.rmSync(dir, { recursive: true, force: true }); }
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
