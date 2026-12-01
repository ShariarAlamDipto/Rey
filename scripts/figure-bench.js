'use strict';
// Live accuracy benchmark for "make this diagram 3D": exam-style diagrams with known truth go
// through Rey's real figure path (your Claude sign-in). Scores separately:
//   read  = every value printed on the diagram appears in Rey's "given" list with the right number
//   built = the rebuilt 3D figure satisfies every true length, right angle, angle and bearing
//   checks/repair/time/tokens as Rey reports them. Saves the rendered figure for each fixture.
// Usage: node scripts/launch.js scripts/figure-bench.js [fixture-id...]
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { FIXTURES } = require('./bench/figures');
const { askFigureProvider } = require('../src/main/providers');
const { checkSummary, bearing, angleAt } = require('../src/main/figure-check');
const { createVisual } = require('../src/main/windows');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function renderDiagram(html) {
  const win = new BrowserWindow({ width: 1180, height: 900, show: false, frame: false, webPreferences: { offscreen: true, sandbox: true } });
  let frame = null;
  win.webContents.on('paint', (_e, _d, img) => { frame = img; });
  win.webContents.setFrameRate(10);
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff">${html}</body>`)}`);
  await wait(700);
  const [w, h] = await win.webContents.executeJavaScript('[document.body.scrollWidth, document.body.scrollHeight]');
  win.destroy();
  const crop = frame.crop({ x: 0, y: 0, width: Math.min(frame.getSize().width, w), height: Math.min(frame.getSize().height, h) });
  return crop;
}

function score(fx, figure) {
  const P = new Map(figure.points.map((p) => [p.id, p]));
  const has = (...ids) => ids.every((id) => P.has(id));
  const items = [];
  const t = fx.truth;
  for (const [a, b, v, derived] of t.lengths) {
    const built = has(a, b) && Math.abs(Math.hypot(P.get(a).x - P.get(b).x, P.get(a).y - P.get(b).y, P.get(a).z - P.get(b).z) - v) <= 0.01 * v;
    const read = derived ? null : figure.given.some((g) => g.kind === 'length' && ((g.a === a && g.b === b) || (g.a === b && g.b === a)) && Math.abs(g.value - v) <= 0.01 * v);
    items.push({ what: `${a}${b} = ${Math.round(v * 100) / 100}`, built, read });
  }
  for (const [vx, p, q] of t.right) items.push({ what: `right angle ${p}${vx}${q}`, built: has(vx, p, q) && Math.abs(angleAt(P.get(vx), P.get(p), P.get(q)) - 90) <= 0.5, read: null });
  for (const [vx, p, q, d] of t.angles) {
    const built = has(vx, p, q) && Math.abs(angleAt(P.get(vx), P.get(p), P.get(q)) - d) <= 0.5;
    const read = figure.given.some((g) => g.kind === 'angle' && g.b === vx && Math.abs(g.value - d) <= 0.5);
    items.push({ what: `angle ${p}${vx}${q} = ${d}°`, built, read });
  }
  for (const [a, b, d, derived] of t.bearings) {
    const diff = has(a, b) ? Math.abs(((bearing(P.get(a), P.get(b)) - d + 540) % 360) - 180) : 999;
    const read = derived ? null : figure.given.some((g) => g.kind === 'bearing' && g.a === a && g.b === b && Math.abs(g.value - d) <= 0.5);
    items.push({ what: `bearing ${a}→${b} ${String(d).padStart(3, '0')}°`, built: diff <= 0.5, read });
  }
  // Mark-scheme working must reach the true final answer.
  if (t.answer) items.push({ what: `final answer ${t.answer}`, built: t.answer.test(figure.solution.at(-1)?.working || ''), read: null });
  return items;
}

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const only = process.argv.filter((a) => FIXTURES.some((f) => f.id === a));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-figbench-'));
  const outDir = path.join(__dirname, '..', 'artifacts', 'figure-bench');
  fs.mkdirSync(outDir, { recursive: true });
  const visual = createVisual();
  visual.setContentProtection(false);
  visual.setBounds({ x: 40, y: 40, width: 640, height: 600 });
  await new Promise((r) => visual.webContents.once('did-finish-load', r));
  const totals = { read: 0, readOf: 0, built: 0, builtOf: 0, perfect: 0, n: 0, ms: 0, inTok: 0, outTok: 0, repairs: 0 };
  for (const fx of FIXTURES.filter((f) => !only.length || only.includes(f.id))) {
    const img = await renderDiagram(fx.html);
    fs.writeFileSync(path.join(outDir, `${fx.id}-diagram.png`), img.toPNG());
    const t = Date.now();
    const res = await askFigureProvider({ provider: 'claude', question: fx.ask, jpeg: img.toJPEG(90), settings: {}, cwd });
    const ms = Date.now() - t;
    totals.n += 1; totals.ms += ms;
    if (!res.ok) { process.stdout.write(`FAIL  ${fx.id}: ${res.error} (${(ms / 1000).toFixed(1)} s)\n`); continue; }
    const items = score(fx, res.figure);
    const read = items.filter((i) => i.read !== null); const built = items;
    totals.read += read.filter((i) => i.read).length; totals.readOf += read.length;
    totals.built += built.filter((i) => i.built).length; totals.builtOf += built.length;
    totals.inTok += (res.meta.inTokens || 0) + (res.meta.cachedTokens || 0); totals.outTok += res.meta.outTokens || 0;
    totals.repairs += res.repairUsed ? 1 : 0;
    const perfect = read.every((i) => i.read) && built.every((i) => i.built);
    totals.perfect += perfect ? 1 : 0;
    process.stdout.write(`${perfect ? 'PASS' : 'MISS'}  ${fx.id.padEnd(10)} read ${read.filter((i) => i.read).length}/${read.length}, built ${built.filter((i) => i.built).length}/${built.length}; Rey's checks ${res.report.passed}/${res.report.checks.length}${res.repairUsed ? ' (after 1 repair)' : ''}; ${(ms / 1000).toFixed(1)} s, out=${res.meta.outTokens || '?'} tokens\n`);
    for (const i of items.filter((x) => x.read === false || !x.built)) process.stdout.write(`        ✗ ${i.what}${i.read === false ? ' not read' : ''}${!i.built ? ' not true in the figure' : ''}\n`);
    if (res.figure.assumptions.length) process.stdout.write(`        assumed: ${res.figure.assumptions.join(' | ')}\n`);
    if (res.figure.unreadable.length) process.stdout.write(`        unreadable: ${res.figure.unreadable.join(' | ')}\n`);
    process.stdout.write(`        says: "${res.figure.explanation.map((s) => s.say).join(' ').slice(0, 260)}"\n`);
    for (const s of res.figure.solution) process.stdout.write(`        | ${s.working}${s.marks ? `  [${s.marks}]` : ''}\n`);
    if (res.problems) process.stdout.write(`        first attempt: ${res.problems.join(' | ')}\n`);
    process.stdout.write(`        floor: ${res.figure.ground.join(',') || '(inferred)'}; upright: ${res.figure.vertical.join(',') || 'none'}\n`);
    fs.writeFileSync(path.join(outDir, `${fx.id}-figure.json`), JSON.stringify(res.figure, null, 1));
    // What the teacher sees: the real visual card with the figure and its check list.
    visual.webContents.send('visual:show', { visual: { kind: 'figure', title: res.figure.title, figure: res.figure, checks: res.report.checks, summary: checkSummary(res.report, res.figure) }, canUndo: false });
    visual.showInactive();
    await wait(900);
    fs.writeFileSync(path.join(outDir, `${fx.id}-figure.png`), (await visual.webContents.capturePage()).toPNG());
  }
  process.stdout.write(`\n${totals.perfect}/${totals.n} diagrams perfect; read ${totals.read}/${totals.readOf} printed values; built ${totals.built}/${totals.builtOf} true relationships; ${totals.repairs} repair(s); avg ${(totals.ms / Math.max(1, totals.n) / 1000).toFixed(1)} s, avg tokens in=${Math.round(totals.inTok / Math.max(1, totals.n))} out=${Math.round(totals.outTok / Math.max(1, totals.n))}\nimages: ${outDir}\n`);
  fs.rmSync(cwd, { recursive: true, force: true });
  app.exit(0);
});
