'use strict';
// Live provider gate (plan P01): sends a generated image containing a random code and a
// "Save" button through the app's real provider adapters, then checks that the reply reads
// the code and points at the button. Uses your Claude Code / Codex sign-in; no API keys.
// Usage: npm run test:live [-- claude|codex]

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { askProvider } = require('../src/main/providers');

const W = 800;
const H = 500;
const BUTTON = { x: 520, y: 330, w: 180, h: 70 };

function makeImage(code, file) {
  const ps = `
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap ${W}, ${H}
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::White)
$g.DrawString('Order form  -  reference ${code}', (New-Object System.Drawing.Font 'Arial', 26), [System.Drawing.Brushes]::Black, 40, 60)
$g.DrawRectangle([System.Drawing.Pens]::Gray, 40, 150, 420, 50)
$g.DrawString('Name', (New-Object System.Drawing.Font 'Arial', 14), [System.Drawing.Brushes]::Gray, 50, 162)
$g.FillRectangle([System.Drawing.Brushes]::SeaGreen, ${BUTTON.x}, ${BUTTON.y}, ${BUTTON.w}, ${BUTTON.h})
$g.DrawString('Save', (New-Object System.Drawing.Font 'Arial', 22), [System.Drawing.Brushes]::White, ${BUTTON.x + 55}, ${BUTTON.y + 18})
$bmp.Save('${file.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Jpeg)
`;
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true });
}

async function check(provider, workDir) {
  const code = Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 24)]).join('');
  const file = path.join(workDir, `${provider}.jpg`);
  makeImage(code, file);
  const started = Date.now();
  const res = await askProvider({
    provider,
    question: 'What is the reference code shown, and where do I click to save? Point at it.',
    history: [],
    image: { jpeg: fs.readFileSync(file) },
    cursor: null,
    regionSelected: false,
    settings: {},
    cwd: workDir,
    requireGrounding: true,
  });
  const ms = Date.now() - started;
  if (!res.ok) return { provider, pass: false, ms, detail: res.error };
  const text = `${res.reply.speech} ${res.reply.details}`;
  const readCode = text.toUpperCase().includes(code);
  const cx = (BUTTON.x + BUTTON.w / 2) / W;
  const cy = (BUTTON.y + BUTTON.h / 2) / H;
  const hit = res.reply.annotations.find((a) => Math.abs(a.x - cx) < 0.08 && Math.abs(a.y - cy) < 0.08);
  return {
    provider,
    pass: readCode && Boolean(hit) && res.meta.sourceEvidence > 0 && !res.meta.sourceClarification,
    ms,
    detail: `code ${code} ${readCode ? 'read' : 'NOT read'}; ${hit ? `pointed at (${hit.x.toFixed(3)}, ${hit.y.toFixed(3)}) vs true (${cx.toFixed(3)}, ${cy.toFixed(3)})` : `no annotation near the Save button (${JSON.stringify(res.reply.annotations)})`}; said: "${res.reply.speech.slice(0, 140)}"`,
  };
}

/** Asks for a 3D model with no screenshot; checks a real multi-part model and paced beats come back. */
async function checkModel(provider, workDir) {
  const started = Date.now();
  const res = await askProvider({
    provider,
    question: 'Draw me a 3D model of a simple house with a door, two windows and a chimney, and explain the parts.',
    history: [], image: null, cursor: null, regionSelected: false, settings: {}, cwd: workDir,
  });
  const ms = Date.now() - started;
  if (!res.ok) return { provider, pass: false, ms, detail: res.error };
  const v = res.reply.visual;
  const parts = v?.objects.length || 0;
  const focused = res.reply.beats.filter((b) => b.focus.length).length;
  return {
    provider,
    pass: v?.kind === '3d' && parts >= 5 && res.reply.beats.length >= 2 && focused >= 1,
    ms,
    detail: `visual=${v?.kind} "${v?.title}" with ${parts} parts [${v?.objects.map((o) => `${o.id}:${o.shape}`).join(', ')}]; ${res.reply.beats.length} beats, ${focused} highlight parts`,
  };
}

if (require.main === module) (async () => {
  const only = process.argv[2];
  const providers = only ? [only] : ['claude', 'codex'];
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-live-'));
  let failed = false;
  try {
    for (const p of providers) {
      process.stdout.write(`${p}: asking… `);
      const r = await check(p, workDir);
      failed ||= !r.pass;
      process.stdout.write(`${r.pass ? 'PASS' : 'FAIL'} in ${(r.ms / 1000).toFixed(1)} s\n  ${r.detail}\n`);
      process.stdout.write(`${p} 3D model: asking… `);
      const m = await checkModel(p, workDir);
      failed ||= !m.pass;
      process.stdout.write(`${m.pass ? 'PASS' : 'FAIL'} in ${(m.ms / 1000).toFixed(1)} s\n  ${m.detail}\n`);
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
  process.exitCode = failed ? 1 : 0;
})();
module.exports = { makeImage, check, checkModel };
