'use strict';
// Live check of handwriting with real Claude (Rey's talk path, same prompt and model): shows it
// a worksheet, asks it to solve or annotate ON SCREEN, then checks what it wrote:
//   - it wrote at all, every line on screen, no character without pen strokes
//   - the writing does not cover the question or the diagram (data-t="keep" areas)
//   - notes land next to the thing they label (data-t="<id>")
//   - the final answer is right (regex per scene)
// and saves the screenshot with the writing drawn on it to artifacts/handwriting/live-*.png.
// Usage: node scripts/launch.js scripts/handwriting-live.js   (3 Claude calls, ~1 min)
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { streamClaude } = require('../src/main/providers/claude-stream');
const { TALK_SYSTEM_PROMPT, parseTalkReply, talkImageSize, buildTalkPrompt } = require('../src/main/talk-prompt');
const { writingToOverlay, asksToWrite } = require('../src/main/handwriting');

const W = 1920;
const H = 1080;
const out = path.join(__dirname, '..', 'artifacts', 'handwriting');
const PAGE = '*{box-sizing:border-box}body{margin:0;background:#fff;color:#111;font:22px Georgia,serif;height:100vh;overflow:hidden}.q{position:absolute;left:70px;top:60px;width:760px;line-height:1.5}';

const SCENES = [
  {
    id: 'bearings',
    question: 'solve part a and write the working on the screen',
    answer: /11\.1|11\.08|11\.0/,
    html: `<style>${PAGE}</style>
<div class="q" data-t="keep"><b>Question 4</b><br>A ship sails 8 km from A to B on a bearing of 065°. It then sails 5 km from B to C on a bearing of 130°.<br>(a) Find the distance AC.<br>(b) Find the bearing of C from A.</div>
<svg data-t="keep" style="position:absolute;left:120px;top:330px" width="620" height="560" viewBox="0 0 620 560">
<g stroke="#111" stroke-width="2.5" fill="none"><line x1="120" y1="460" x2="120" y2="300"/><line x1="120" y1="460" x2="400" y2="330"/><line x1="400" y1="330" x2="400" y2="180"/><line x1="400" y1="330" x2="520" y2="430"/><line x1="120" y1="460" x2="520" y2="430" stroke-dasharray="8 7"/></g>
<g font-family="Georgia" font-size="22"><text x="92" y="490">A</text><text x="392" y="318">B</text><text x="530" y="450">C</text><text x="108" y="292">N</text><text x="388" y="172">N</text><text x="240" y="370">8 km</text><text x="470" y="370">5 km</text></g></svg>`,
  },
  {
    id: 'algebra',
    question: 'solve this equation step by step on the screen',
    answer: /x\s*=\s*5(?!\d)/,
    html: `<style>${PAGE}</style><div class="q" data-t="keep"><b>Exercise 2</b><br>Solve for x:<br><span style="font-size:34px">3(x − 2) + 7 = 2x + 6</span></div>`,
  },
  {
    id: 'triangle',
    question: 'label the hypotenuse and the right angle on this triangle with handwritten notes',
    answer: null,
    targets: { hyp: /hyp/i, right: /right|90/i },
    html: `<style>${PAGE}</style><div class="q" data-t="keep">Triangle PQR</div>
<svg style="position:absolute;left:300px;top:220px" width="800" height="620" viewBox="0 0 800 620">
<g stroke="#111" stroke-width="3" fill="none"><line x1="100" y1="520" x2="100" y2="120" data-t="side-pq"/><line x1="100" y1="520" x2="640" y2="520"/><line data-t="hyp" x1="100" y1="120" x2="640" y2="520"/><polyline points="100,490 130,490 130,520" data-t="right"/></g>
<g font-family="Georgia" font-size="26"><text x="70" y="115">P</text><text x="70" y="550">Q</text><text x="650" y="550">R</text></g></svg>`,
  },
  {
    // The owner's session: asked for a definition, Rey wrote CMP/BEQ steps instead.
    id: 'definition',
    question: 'Just write me a formal definition of how a conditional branch works in ARM assembly on the screen',
    answer: /\b(?:conditional branch|it)\b[^|]{0,40}\bis an? (?:instruction|branch)\b/i, // a definition sentence…
    forbid: /^\s*(?:CMP|BEQ|BNE|BGT|BLT|step\b|\d[.)])/im,                            // …not steps or an example
    html: `<style>${PAGE}</style>
<div class="q" data-t="keep"><b>Lecture 6 · Conditional execution</b><br>The CPSR holds four condition flags: N (negative), Z (zero), C (carry), V (overflow).<br>
<pre style="font-size:20px">    CMP  R0, #5
    BEQ  done
    ADD  R1, R1, #1
done:</pre></div>`,
  },
];

async function render(scene) {
  const win = new BrowserWindow({ width: W, height: H, useContentSize: true, show: false, frame: false, webPreferences: { offscreen: true, sandbox: true } });
  let frame = null;
  win.webContents.on('paint', (_e, _dirty, img) => { frame = img; });
  win.webContents.setFrameRate(10);
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8">${scene.html}`)}`);
  await new Promise((r) => setTimeout(r, 800));
  const [vw, vh] = await win.webContents.executeJavaScript('[window.innerWidth, window.innerHeight]');
  const kx = W / vw; const ky = H / vh; // page CSS px -> screenshot px (display scaling)
  const rects = (await win.webContents.executeJavaScript(`[...document.querySelectorAll('[data-t]')].map((e) => { const r = e.getBoundingClientRect(); return { t: e.dataset.t, x: r.left, y: r.top, w: r.width, h: r.height }; })`))
    .map((r) => ({ t: r.t, x: r.x * kx, y: r.y * ky, w: r.w * kx, h: r.h * ky }));
  win.destroy();
  return { image: frame.resize({ width: W, height: H, quality: 'best' }), rects };
}

const overlapArea = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const distToRect = (p, r) => Math.hypot(Math.max(r.x - p.x, 0, p.x - (r.x + r.w)), Math.max(r.y - p.y, 0, p.y - (r.y + r.h)));

async function composite(image, items, file) {
  const win = new BrowserWindow({ width: W, height: H, useContentSize: true, show: false, frame: false, webPreferences: { offscreen: true, sandbox: true } });
  let frame = null;
  win.webContents.on('paint', (_e, _dirty, img) => { frame = img; });
  // Transparent ink with a light outline, as the overlay draws it.
  const svg = items.map((i) => {
    const ink = i.style === 'note' ? '#d61f3c' : '#1d3fa8';
    const w = Math.max(1.6, i.size * 0.1);
    const line = (st, colour, width) => `<polyline points="${st.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
    return i.strokes.map((st) => line(st, 'rgba(255,255,255,0.8)', w + 2.4)).join('') + i.strokes.map((st) => line(st, ink, w)).join('');
  }).join('');
  const html = `<!doctype html><body style="margin:0;overflow:hidden"><img src="data:image/png;base64,${image.toPNG().toString('base64')}" style="position:absolute;left:0;top:0;width:100vw;height:100vh"><svg style="position:absolute;left:0;top:0;width:100vw;height:100vh" viewBox="0 0 ${W} ${H}">${svg}</svg></body>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await new Promise((r) => setTimeout(r, 800));
  win.destroy();
  fs.writeFileSync(file, frame.resize({ width: W, height: H, quality: 'best' }).toPNG());
}

async function runScene(scene, cwd) {
  const { image, rects } = await render(scene);
  const size = talkImageSize({ width: W, height: H });
  const res = await streamClaude({
    text: buildTalkPrompt({ question: scene.question, imageSize: size, writing: asksToWrite(scene.question) }), cwd, command: 'claude', model: 'sonnet', systemPrompt: TALK_SYSTEM_PROMPT,
    image: { base64: image.resize({ ...size, quality: 'best' }).toJPEG(85).toString('base64'), mediaType: 'image/jpeg', label: `screenshot (${size.width}x${size.height} pixels)` }, onText: () => {},
  });
  if (!res.ok) return { id: scene.id, fail: [`model error: ${res.error}`] };
  const parsed = parseTalkReply(res.text, size);
  const writes = parsed.marks.filter((m) => m.kind === 'write' || m.kind === 'note');
  let card = null;
  const items = [];
  const missing = new Set();
  for (const m of writes) {
    const r = writingToOverlay(m, { display: { width: W, height: H }, card });
    card = r.card;
    r.missing.forEach((c) => missing.add(c));
    if (r.item) items.push(r.item);
  }
  const fail = [];
  if (!items.length) fail.push('wrote nothing');
  if (missing.size) fail.push(`no strokes for ${[...missing].join('')}`);
  const keep = rects.filter((r) => r.t === 'keep');
  // Working must stay off the question and diagram; a NOTE is a label, meant to sit beside its part.
  const blocks = items.filter((i) => i.style !== 'note');
  const covered = blocks.reduce((a, i) => a + keep.reduce((b, k) => b + overlapArea({ x: i.x, y: i.y, w: i.width, h: i.height }, k), 0), 0);
  const writtenArea = blocks.reduce((a, i) => a + i.width * i.height, 0) || 1;
  if (covered / writtenArea > 0.05) fail.push(`covers the question/diagram (${Math.round((100 * covered) / writtenArea)}% of the writing)`);
  const text = writes.map((m) => m.text).join(' | ');
  if (scene.answer && !scene.answer.test(text)) fail.push('what was asked for was not written');
  if (scene.forbid && writes.some((m) => scene.forbid.test(m.text))) fail.push('wrote steps/examples instead of what was asked');
  const notes = [];
  for (const [t, re] of Object.entries(scene.targets || {})) {
    const target = rects.find((r) => r.t === t);
    const note = items.find((i, k) => writes[k].kind === 'note' && re.test(writes[k].text)) || items.find((i, k) => re.test(writes[k].text));
    const d = note ? Math.round(Math.min(distToRect({ x: note.x, y: note.y + note.height / 2 }, target), distToRect({ x: note.x + note.width, y: note.y + note.height / 2 }, target))) : null;
    notes.push(`${t}:${d === null ? 'missing' : `${d}px`}`);
    if (d === null || d > 120) fail.push(`note for ${t} ${d === null ? 'missing' : `${d}px away`}`);
  }
  const file = path.join(out, `live-${scene.id}.png`);
  await composite(image, items, file);
  return { id: scene.id, fail, spoken: parsed.spoken, text, notes, file, ms: res.meta.totalMs, out: res.meta.outTokens };
}

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  fs.mkdirSync(out, { recursive: true });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-hw-live-'));
  const results = await Promise.all(SCENES.map((s) => runScene(s, cwd).catch((e) => ({ id: s.id, fail: [e.message] }))));
  for (const r of results) {
    process.stdout.write(`${r.fail.length ? 'FAIL' : 'PASS'}  ${r.id.padEnd(9)} ${r.fail.join('; ')}\n`);
    if (r.spoken !== undefined) process.stdout.write(`      said: ${r.spoken}\n      wrote: ${r.text}\n      ${r.notes.length ? `notes: ${r.notes.join(' ')}  ` : ''}out=${r.out} tokens  ${r.file}\n`);
  }
  process.stdout.write(`${results.filter((r) => !r.fail.length).length}/${results.length} passed\n`);
  app.exit(0);
});
