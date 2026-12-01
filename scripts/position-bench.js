'use strict';
// Positioning benchmark: renders realistic screens (mail, settings, code editor, spreadsheet)
// at a real display resolution, asks Rey's two answer paths to point at known elements, and
// measures where the mark lands against the element's true rendered bounds.
//   talk = fast spoken path ([POINT:x,y] in screenshot pixels)
//   ask  = structured path (beats/marks; used for diagrams and 3D models)
//   drive = "do it for me" (one click proposed on the screenshot)
// Usage: node scripts/launch.js scripts/position-bench.js [talk|ask|drive|all] [scene-id...]
// Uses your Claude sign-in. Never captures your real screen.
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SCENES } = require('./bench/scenes');
const { askProvider, askNextAction } = require('../src/main/providers');
const { streamClaude } = require('../src/main/providers/claude-stream');
const { TALK_SYSTEM_PROMPT, parseTalkReply, talkImageSize, buildTalkPrompt } = require('../src/main/talk-prompt');

const W = 1920;
const H = 1080;
const SLACK = 6; // px around the element still counts as on target
const CONCURRENCY = 3;

async function render(scene) {
  // Offscreen rendering: the page is never shown and is not limited to this monitor's size.
  const win = new BrowserWindow({ width: W, height: H, useContentSize: true, show: false, frame: false, webPreferences: { offscreen: true, sandbox: true } });
  let frame = null;
  win.webContents.on('paint', (_e, _dirty, img) => { frame = img; });
  win.webContents.setFrameRate(10);
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8">${scene.html}`)}`);
  await new Promise((r) => setTimeout(r, 800));
  // Elements sharing an id are unioned into one target box.
  const rects = await win.webContents.executeJavaScript(`[...document.querySelectorAll('[data-t]')].reduce((acc, e) => { const r = e.getBoundingClientRect(); const o = acc[e.dataset.t]; acc[e.dataset.t] = o ? { x: Math.min(o.x, r.left), y: Math.min(o.y, r.top), w: Math.max(o.x + o.w, r.right) - Math.min(o.x, r.left), h: Math.max(o.y + o.h, r.bottom) - Math.min(o.y, r.top) } : { x: r.left, y: r.top, w: r.width, h: r.height }; return acc; }, {})`);
  const [vw, vh] = await win.webContents.executeJavaScript('[window.innerWidth, window.innerHeight]');
  win.destroy();
  if (!frame || frame.isEmpty()) throw new Error('scene did not render');
  const shot = frame.resize({ width: W, height: H, quality: 'best' });
  const kx = W / vw; // page CSS px -> screenshot px
  const ky = H / vh;
  return { image: shot, rects: Object.fromEntries(Object.entries(rects).map(([id, r]) => [id, { x: r.x * kx, y: r.y * ky, w: r.w * kx, h: r.h * ky }])) };
}

/** Scores the mark closest to the target: explanations often mark context first (an error, then the button). */
function score(points, rect) {
  const all = (points || []).map((p) => scoreOne(p, rect)).sort((a, b) => (b.hit - a.hit) || (a.err - b.err));
  return all[0] || { hit: false, err: null };
}

function scoreOne(point, rect) {
  const px = point.x * W;
  const py = point.y * H;
  const hit = px >= rect.x - SLACK && px <= rect.x + rect.w + SLACK && py >= rect.y - SLACK && py <= rect.y + rect.h + SLACK;
  return { hit, err: Math.round(Math.hypot(px - (rect.x + rect.w / 2), py - (rect.y + rect.h / 2))), px: Math.round(px), py: Math.round(py) };
}

async function viaTalk(image, question, cwd) {
  const size = talkImageSize({ width: W, height: H });
  const jpeg = image.resize({ ...size, quality: 'best' }).toJPEG(85);
  const res = await streamClaude({
    text: buildTalkPrompt({ question, imageSize: size }), cwd, command: 'claude', model: 'sonnet', systemPrompt: TALK_SYSTEM_PROMPT,
    image: { base64: jpeg.toString('base64'), mediaType: 'image/jpeg', label: `screenshot (${size.width}x${size.height} pixels)` }, onText: () => {},
  });
  if (!res.ok) return { error: res.error };
  const parsed = parseTalkReply(res.text, size);
  return { points: [...parsed.points, ...parsed.marks].map((m) => ({ x: m.x, y: m.y })), meta: res.meta };
}

async function viaAsk(image, question, cwd) {
  const longest = Math.max(W, H);
  const k = Math.min(1, 1568 / longest);
  const jpeg = image.resize({ width: Math.round(W * k), height: Math.round(H * k), quality: 'best' }).toJPEG(85);
  const res = await askProvider({ provider: 'claude', question, history: [], image: { jpeg }, cursor: null, regionSelected: false, settings: {}, cwd, requireGrounding: true });
  if (!res.ok) return { error: res.error };
  const marks = [...(res.reply.annotations || []), ...res.reply.beats.flatMap((b) => b.marks)];
  return { points: marks.map((m) => ({ x: m.x, y: m.y })), meta: res.meta };
}

async function viaDrive(image, question, cwd) {
  const size = talkImageSize({ width: W, height: H });
  const jpeg = image.resize({ ...size, quality: 'best' }).toJPEG(85);
  const res = await askNextAction({ provider: 'claude', goal: `Click the one control or item that answers: "${question}"`, steps: [], stepNumber: 1, maxSteps: 25, jpeg, imageSize: size, settings: { talkModel: 'sonnet' }, cwd });
  if (!res.ok) return { error: res.error };
  const a = res.step.action;
  return { points: a.x !== undefined ? [{ x: a.x, y: a.y }] : [], meta: res.step.meta };
}

async function pool(jobs, n) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < jobs.length) { const j = i++; out[j] = await jobs[j](); } }));
  return out;
}

app.on('window-all-closed', () => {}); // keep running after the scene windows close
app.whenReady().then(async () => {
  const mode = ['talk', 'ask', 'drive', 'all'].includes(process.argv[2]) ? process.argv[2] : 'all';
  const only = process.argv.slice(2).filter((a) => SCENES.some((s) => s.id === a));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-bench-'));
  const outDir = path.join(__dirname, '..', 'artifacts', 'position-bench');
  fs.mkdirSync(outDir, { recursive: true });
  const jobs = [];
  for (const scene of SCENES.filter((s) => !only.length || only.includes(s.id))) {
    const { image, rects } = await render(scene);
    fs.writeFileSync(path.join(outDir, `${scene.id}.png`), image.toPNG());
    for (const target of scene.targets) {
      for (const via of mode === 'all' ? ['talk', 'ask', 'drive'] : [mode]) {
        jobs.push(async () => {
          const t = Date.now();
          const r = await ({ talk: viaTalk, ask: viaAsk, drive: viaDrive })[via](image, target.q, cwd);
          const s = r.error ? { hit: false, err: null } : score(r.points, rects[target.t]);
          const rect = rects[target.t];
          const line = `${s.hit ? 'HIT ' : 'MISS'} ${via.padEnd(5)} ${scene.id}/${target.t.padEnd(7)} "${target.q}" -> ${r.error ? `error ${String(r.error).slice(0, 120)}` : r.points.length ? `(${s.px},${s.py}) off ${s.err}px [${r.points.length} mark(s)]; box ${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.w)}x${Math.round(rect.h)}` : 'no mark'}  ${((Date.now() - t) / 1000).toFixed(1)}s in=${r.meta?.inTokens ?? '?'} cached=${r.meta?.cachedTokens ?? '?'} out=${r.meta?.outTokens ?? '?'}`;
          process.stdout.write(`${line}\n`);
          return { via, ...s, meta: r.meta || {} };
        });
      }
    }
  }
  const results = await pool(jobs, CONCURRENCY);
  for (const via of ['talk', 'ask', 'drive']) {
    const rs = results.filter((r) => r.via === via);
    if (!rs.length) continue;
    const errs = rs.map((r) => r.err).filter((e) => e !== null).sort((a, b) => a - b);
    const sum = (k) => rs.reduce((a, r) => a + (r.meta[k] || 0), 0);
    process.stdout.write(`${via}: ${rs.filter((r) => r.hit).length}/${rs.length} on target, median error ${errs.length ? errs[Math.floor(errs.length / 2)] : '-'} px, avg tokens in=${Math.round(sum('inTokens') / rs.length)} cached=${Math.round(sum('cachedTokens') / rs.length)} out=${Math.round(sum('outTokens') / rs.length)}\n`);
  }
  fs.rmSync(cwd, { recursive: true, force: true });
  app.exit(0);
});
