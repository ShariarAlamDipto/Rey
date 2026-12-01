'use strict';
/* global overlay */
// Draws validated, already-mapped annotation items (display-local DIP) as SVG.
// Items arrive from main only; nothing here interprets model text as markup.

const NS = 'http://www.w3.org/2000/svg';
const marks = document.getElementById('marks');
const regionLayer = document.getElementById('regionLayer');
let ttlTimer = null;

// The window covers the display's work area (not the taskbar), so its corner can sit away
// from the display's corner. Everything is drawn in display-local coordinates through the
// SVG viewBox; `view` is the visible part of the display in those coordinates.
const origin = { x: 0, y: 0 };
const view = () => ({ left: origin.x, top: origin.y, right: origin.x + window.innerWidth, bottom: origin.y + window.innerHeight });
function fitView() {
  document.getElementById('layer').setAttribute('viewBox', `${origin.x} ${origin.y} ${window.innerWidth} ${window.innerHeight}`);
}
window.addEventListener('resize', fitView);
fitView();

function el(tag, attrs = {}, cls = '') {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (cls) node.setAttribute('class', cls);
  return node;
}

// ---- Hand-drawn marks ----------------------------------------------------------
// Marks look sketched (slight wobble, overshooting circles) and draw themselves in, like a
// teacher with a marker. Each beat of Rey's answer appends its marks as the line is spoken.
const COLORS = { red: '#ff4d6d', yellow: '#facc15', green: '#34d399', blue: '#60a5fa', purple: '#c084fc', white: '#f8fafc' };
let markCount = 0;

// Deterministic jitter so a mark does not shimmer if redrawn.
let seed = 1;
const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const jitter = (amt) => (rand() - 0.5) * 2 * amt;

function headFor(color) {
  const id = `head-${color.slice(1)}`;
  if (!document.getElementById(id)) {
    const m = el('marker', { id, viewBox: '0 0 10 10', refX: 7, refY: 5, markerWidth: 5, markerHeight: 5, orient: 'auto-start-reverse' });
    m.append(el('path', { d: 'M0,0 L10,5 L0,10 z', fill: color }));
    document.querySelector('defs').append(m);
  }
  return `url(#${id})`;
}

function strokePath(d, color, { width = 4, delay = 0, extra = {} } = {}) {
  const path = el('path', { d, ...extra }, 'stroke');
  path.style.stroke = color;
  path.style.strokeWidth = String(width);
  marks.append(path);
  const len = Math.ceil(path.getTotalLength());
  path.style.setProperty('--len', String(len));
  path.style.animationDelay = `${delay}ms`;
  path.classList.add('draw-in');
  return path;
}

/** Smooth curve through points (Catmull-Rom converted to cubic Béziers). */
function smoothPath(pts) {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]; const p1 = pts[i]; const p2 = pts[i + 1]; const p3 = pts[Math.min(pts.length - 1, i + 2)];
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6},${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6},${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]},${p2[1]}`;
  }
  return d;
}

function sketchEllipse(cx, cy, rx, ry) {
  // A little more than a full turn with a wobbling radius, like a quick pen circle.
  const pts = [];
  const start = -Math.PI * 0.6 + jitter(0.3);
  const sweep = Math.PI * 2.25;
  for (let i = 0; i <= 28; i++) {
    const t = start + (sweep * i) / 28;
    const k = 1 + jitter(0.045) + (i / 28) * 0.06;
    pts.push([cx + Math.cos(t) * rx * k, cy + Math.sin(t) * ry * k]);
  }
  return smoothPath(pts);
}

function sketchLine(x1, y1, x2, y2, wobble = 2.5) {
  const pts = [];
  for (let i = 0; i <= 6; i++) pts.push([x1 + ((x2 - x1) * i) / 6 + jitter(wobble), y1 + ((y2 - y1) * i) / 6 + jitter(wobble)]);
  return smoothPath(pts);
}

function pill(x, y, text, color) {
  const g = el('g', {}, 'pill');
  const t = el('text', { x: x + 10, y });
  t.textContent = text;
  const r = el('rect', { x, y: y - 14, rx: 8, height: 28, width: 20 });
  r.style.fill = color;
  if (color === COLORS.yellow || color === COLORS.white) t.style.fill = '#111827';
  g.append(r, t);
  marks.append(g);
  const w = t.getComputedTextLength() + 20;
  const v = view();
  const nx = Math.max(v.left + 6, Math.min(x, v.right - w - 6));
  const ny = Math.max(v.top + 16, Math.min(y, v.bottom - 16));
  r.setAttribute('width', String(w)); r.setAttribute('x', String(nx)); r.setAttribute('y', String(ny - 14));
  t.setAttribute('x', String(nx + 10)); t.setAttribute('y', String(ny));
}

function badge(x, y, n, color) {
  const g = el('g', {}, 'badge');
  const t = el('text', { x, y });
  t.textContent = String(n);
  const c = el('circle', { cx: x, cy: y, r: 12 });
  c.style.fill = color;
  g.append(c, t);
  marks.append(g);
}

function drawArrow(item, color) {
  // Tail sits toward the screen centre so the arrow never starts off-screen.
  const v = view();
  const dx = item.cx < (v.left + v.right) / 2 ? 1 : -1;
  const dy = item.cy < (v.top + v.bottom) / 2 ? 1 : -1;
  const sx = item.cx + dx * 120; const sy = item.cy + dy * 85;
  const ex = item.cx + dx * 12; const ey = item.cy + dy * 9;
  const mx = (sx + ex) / 2 + dy * 22 + jitter(6); const my = (sy + ey) / 2 - dx * 22 + jitter(6);
  strokePath(`M${sx},${sy} Q${mx},${my} ${ex},${ey}`, color, { extra: { 'marker-end': headFor(color) } });
  return { x: sx + (dx > 0 ? 6 : -6), y: sy + dy * 22 };
}

function drawEllipse(item, color) {
  const rx = Math.max(20, item.w / 2 + 10);
  const ry = Math.max(16, item.h / 2 + 10);
  strokePath(sketchEllipse(item.cx, item.cy, rx, ry), color);
  return { x: item.cx - rx, y: item.cy - ry - 22 };
}

function drawBox(item, color) {
  const w = Math.max(24, item.w + 12); const h = Math.max(18, item.h + 12);
  const x = item.cx - w / 2; const y = item.cy - h / 2;
  const d = [sketchLine(x, y, x + w, y), sketchLine(x + w, y, x + w, y + h), sketchLine(x + w, y + h, x, y + h), sketchLine(x, y + h, x, y)].join(' ');
  strokePath(d, color);
  return { x, y: y - 22 };
}

function drawHighlight(item, color) {
  const w = Math.max(24, item.w + 8); const h = Math.max(14, item.h + 6);
  const x = item.cx - w / 2; const y = item.cy - h / 2;
  const r = el('rect', { x, y, width: w, height: h, rx: 4 }, 'marker');
  r.style.fill = color;
  marks.append(r);
  return { x, y: y - 22 };
}

function drawUnderline(item, color) {
  const w = Math.max(30, item.w); const y = item.cy + Math.max(10, item.h / 2 + 4);
  strokePath(sketchLine(item.cx - w / 2, y, item.cx + w / 2, y, 1.8), color, { width: 3.5 });
  return { x: item.cx - w / 2, y: y + 22 };
}

/** A closed outline (triangle, square, circle…) drawn with sketchy straight edges, crisp corners. */
function drawShape(item, color) {
  const pts = item.points;
  if (pts.length < 2) return { x: item.cx, y: item.cy };
  const round = pts.length > 8; // circles/ellipses: one smooth stroke
  const d = round
    ? smoothPath([...pts, pts[0], pts[1]])
    : pts.map((p, i) => { const q = pts[(i + 1) % pts.length]; return sketchLine(p[0], p[1], q[0], q[1], 1.6); }).join(' ');
  strokePath(d, color, { width: 5 });
  const top = pts.reduce((a, p) => (p[1] < a[1] ? p : a), pts[0]);
  return { x: top[0] + 12, y: top[1] - 22 };
}

// ---- Exact graph marks ------------------------------------------------------------------
// Points computed by Rey from the graph's axes (src/main/graph): straight polylines with no
// wobble, so a curve lies exactly where it should. Dashed guides skip the draw-in.
function drawPlot(item, color) {
  const segments = (item.segments || []).filter((s) => s.length >= 2);
  if (!segments.length) return { x: item.cx, y: item.cy };
  const d = segments.map((s) => `M${s.map((p) => `${p[0]},${p[1]}`).join(' L')}`).join(' ');
  if (item.dashed) {
    const path = el('path', { d }, 'stroke graph-guide');
    path.style.stroke = color;
    marks.append(path);
  } else {
    strokePath(d, color, { width: 3 });
  }
  const last = segments[segments.length - 1];
  const [lx, ly] = last[last.length - 1];
  return { x: lx + 8, y: ly - 18 };
}

/** A shaded region (translucent, no outline: its boundary lines are drawn separately). */
function drawFill(item, color) {
  const d = (item.polygons || []).filter((p) => p.length >= 3).map((p) => `M${p.map((q) => `${q[0]},${q[1]}`).join(' L')} Z`).join(' ');
  if (d) {
    const path = el('path', { d }, 'graph-fill');
    path.style.fill = color;
    marks.append(path);
  }
  return { x: item.cx, y: item.cy };
}

/** A region or shape name ("R", "A") written on the graph, centred on its point. */
function drawTag(item, color) {
  const t = el('text', { x: item.cx, y: item.cy }, 'graph-tag');
  t.textContent = item.label;
  t.style.fill = color;
  marks.append(t);
  return { x: item.cx, y: item.cy };
}

function drawCross(item, color) {
  const r = 6;
  const d = `M${item.cx - r},${item.cy - r} L${item.cx + r},${item.cy + r} M${item.cx - r},${item.cy + r} L${item.cx + r},${item.cy - r}`;
  strokePath(d, color, { width: 3 });
  return { x: item.cx + 10, y: item.cy - 18 };
}

function drawFreehand(item, color) {
  if (item.points.length < 2) return { x: item.cx, y: item.cy };
  strokePath(smoothPath(item.points), color, { extra: { 'marker-end': headFor(color) } });
  const [lx, ly] = item.points[item.points.length - 1];
  return { x: lx + 10, y: ly - 22 };
}

// ---- Handwriting ------------------------------------------------------------------
// Main lays the text out as pen strokes (src/main/handwriting.js); here each stroke is
// written in, one after another, at a hand's pace. Blocks queue behind each other so lines
// never write at the same time. The ink is transparent writing straight on the screen with a
// thin light outline (readable on dark windows too). Each piece of writing ("board" lines that
// continue each other, or one "note") gets a small close button.
const INK = { blue: '#1d3fa8', red: '#d61f3c', green: '#13803f', purple: '#7a22ce', black: '#111827', white: '#f8fafc', yellow: '#facc15' };
const WRITE_MAX_MS = 5500; // one block never takes longer than this to write
let inkBusyUntil = 0;
const writings = new Map(); // id -> { g, halos, inks, close, at:{x,y}, box }
const CLOSE_R = 11;
let noteCount = 0;

/** Tells main where the ✕ buttons are: the overlay takes a click only over one of them. */
function reportCloseTargets() {
  // Main tests the pointer against the window, so report window-local positions.
  overlay.closeTargets([...writings.values()].map((w) => ({ x: w.at.x - origin.x, y: w.at.y - origin.y, r: CLOSE_R })));
}

function closeWriting(id) {
  const w = writings.get(id);
  if (!w) return;
  w.g.remove();
  writings.delete(id);
  reportCloseTargets();
  overlay.writingClosed(id);
}

function closeButton(id) {
  const g = el('g', { role: 'button', 'aria-label': 'Close this writing' }, 'close');
  const title = el('title');
  title.textContent = 'Close this writing';
  g.append(title, el('circle', { r: CLOSE_R }), el('path', { d: 'M-4,-4 L4,4 M4,-4 L-4,4' }));
  g.addEventListener('click', () => closeWriting(id));
  return g;
}

/** The group a writing item belongs to (lines of one block share one), with its ✕ moved to fit. */
function writingFor(item) {
  const id = item.boardId || `note-${++noteCount}`;
  let w = writings.get(id);
  if (!w) {
    const g = el('g', { 'data-writing': id }, 'writing');
    const halos = el('g'); const inks = el('g');
    w = { g, halos, inks, close: closeButton(id), box: null };
    g.append(halos, inks, w.close);
    marks.append(g);
    writings.set(id, w);
  }
  const b = { x1: item.x, y1: item.y, x2: item.x + item.width, y2: item.y + item.height };
  w.box = w.box ? { x1: Math.min(w.box.x1, b.x1), y1: Math.min(w.box.y1, b.y1), x2: Math.max(w.box.x2, b.x2), y2: Math.max(w.box.y2, b.y2) } : b;
  // Top-right of the writing, kept on screen.
  const v = view();
  w.at = { x: Math.min(v.right - 16, w.box.x2 + 20), y: Math.max(v.top + 16, w.box.y1 + 4) };
  w.close.setAttribute('transform', `translate(${w.at.x},${w.at.y})`);
  reportCloseTargets();
  return w;
}

function strokeD(pts) {
  return pts.length > 2 ? smoothPath(pts) : `M${pts[0][0]},${pts[0][1]} L${pts[pts.length - 1][0]},${pts[pts.length - 1][1]}`;
}

function drawWriting(item) {
  const note = item.style === 'note';
  const ink = INK[item.color] || INK[note ? 'red' : 'blue'];
  const w = writingFor(item);
  const width = Math.max(1.6, item.size * 0.1);
  const paths = item.strokes.filter((s) => s.length >= 2).map((pts) => {
    const d = strokeD(pts);
    const halo = el('path', { d }, 'ink halo');
    const path = el('path', { d }, 'ink');
    path.style.stroke = ink;
    path.style.strokeWidth = String(width);
    halo.style.strokeWidth = String(width + 2.4);
    w.halos.append(halo); // every outline under every stroke, so outlines never cut across ink
    w.inks.append(path);
    return { path, halo, len: Math.ceil(path.getTotalLength()) || 1 };
  });
  // A hand's pace (about eight letters a second), sped up so a block never drags on.
  const lift = 28; // ms between strokes, the pen moving to the next one
  const natural = paths.reduce((t, p) => t + p.len / (item.size * 0.045) + lift, 0);
  const speedUp = Math.max(1, natural / WRITE_MAX_MS);
  const now = performance.now();
  let t = Math.max(0, inkBusyUntil - now);
  for (const { path, halo, len } of paths) {
    const ms = Math.max(30, len / (item.size * 0.045) / speedUp);
    for (const p of [halo, path]) {
      p.style.setProperty('--len', String(len));
      p.style.animationDelay = `${Math.round(t)}ms`;
      p.style.animationDuration = `${Math.round(ms)}ms`;
      p.classList.add('write-in');
    }
    t += ms + lift / speedUp;
  }
  inkBusyUntil = now + t;
}

/** @param {{items:object[], ttlMs?:number, append?:boolean, numbered?:boolean}} payload */
function draw({ items, ttlMs, append, numbered: wantNumbers }) {
  if (!append) { clear(); markCount = 0; }
  clearTimeout(ttlTimer);
  // Spoken explanations mark things in speaking order, so they skip the number badges.
  const numbered = wantNumbers ?? (append || items.length > 1);
  items.forEach((item) => {
    seed = Math.max(1, Math.round(item.cx * 7 + item.cy * 13)) % 2147483646 || 1;
    const color = COLORS[item.color] || (/^#[0-9a-f]{6}$/i.test(item.color || '') ? item.color : COLORS.red);
    let anchor;
    if (item.kind === 'selection') { drawBox(item, '#f08a3c'); return; }
    if (item.kind === 'write') { drawWriting(item); return; }
    if (item.kind === 'arrow') anchor = drawArrow(item, color);
    else if (item.kind === 'circle' || item.kind === 'target') anchor = drawEllipse(item.kind === 'target' ? { ...item, w: 26, h: 26 } : item, color);
    else if (item.kind === 'box') anchor = drawBox(item, color);
    else if (item.kind === 'highlight') anchor = drawHighlight(item, COLORS[item.color] ? color : COLORS.yellow);
    else if (item.kind === 'underline') anchor = drawUnderline(item, color);
    else if (item.kind === 'path') anchor = drawFreehand(item, color);
    else if (item.kind === 'shape') anchor = drawShape(item, color);
    else if (item.kind === 'plot') anchor = drawPlot(item, color);
    else if (item.kind === 'cross') anchor = drawCross(item, color);
    else if (item.kind === 'fill') { drawFill(item, color); return; }
    else if (item.kind === 'tag') { drawTag(item, color); return; }
    else anchor = { x: item.cx, y: item.cy };
    markCount += 1;
    const graphMark = item.kind === 'plot' || item.kind === 'cross';
    const badged = numbered && !graphMark && item.kind !== 'target' && item.kind !== 'label';
    if (badged) badge(anchor.x, anchor.y, markCount, color);
    if (item.label) pill(anchor.x + (badged ? 18 : 0), anchor.y, item.label, color);
  });
  ttlTimer = setTimeout(clear, Math.min(Math.max(ttlMs || 30000, 1000), 600000));
}

function clear() {
  clearTimeout(ttlTimer);
  marks.replaceChildren();
  inkBusyUntil = 0;
  if (writings.size) { writings.clear(); reportCloseTargets(); }
}

// ---- Region selection -------------------------------------------------------
let drag = null;
let regionActive = false;
let dragPointer = null;

function cancelDrag(notify = true) {
  drag = null;
  regionLayer.replaceChildren();
  const pointer = dragPointer;
  dragPointer = null;
  if (pointer !== null && document.documentElement.hasPointerCapture?.(pointer)) document.documentElement.releasePointerCapture(pointer);
  if (notify) overlay.regionDragging(false);
}

function endRegion() {
  regionActive = false;
  // Main releases the display lock when it handles completion/cancellation.
  cancelDrag(false);
  document.body.classList.remove('region');
  document.getElementById('regionHint').hidden = true;
  regionLayer.replaceChildren();
}

overlay.onRegionStart(() => {
  clear();
  regionActive = true;
  document.body.classList.add('region');
  document.getElementById('regionHint').hidden = false;
});
overlay.onRegionStop(endRegion);

window.addEventListener('pointerdown', (e) => {
  if (!regionActive || e.button !== 0) return;
  dragPointer = e.pointerId;
  try { document.documentElement.setPointerCapture(e.pointerId); } catch { /* Pointer may already be cancelled. */ }
  overlay.regionDragging(true);
  // Display-local, like everything Rey draws and captures.
  drag = { x1: e.clientX + origin.x, y1: e.clientY + origin.y, x2: e.clientX + origin.x, y2: e.clientY + origin.y };
});
window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  drag.x2 = e.clientX + origin.x; drag.y2 = e.clientY + origin.y;
  const x = Math.min(drag.x1, drag.x2);
  const y = Math.min(drag.y1, drag.y2);
  regionLayer.replaceChildren(el('rect', { x, y, width: Math.abs(drag.x2 - drag.x1), height: Math.abs(drag.y2 - drag.y1) }, 'selection'));
});
window.addEventListener('pointerup', (e) => {
  if (!drag || e.button !== 0 || e.pointerId !== dragPointer) return;
  drag.x2 = e.clientX + origin.x; drag.y2 = e.clientY + origin.y;
  const result = { ...drag };
  endRegion();
  overlay.regionDone(result);
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && regionActive) { endRegion(); overlay.regionCancel(); }
});
// Focus loss while crossing monitors must not clear the box or cancel clipping.
// Pointer capture keeps the active gesture; an actual pointer cancellation permits retry.
window.addEventListener('pointercancel', () => { if (regionActive && drag) cancelDrag(); });

overlay.onDraw(draw);
overlay.onClear(clear);
overlay.onGlow((on) => { document.getElementById('glow').hidden = !on; });
overlay.onOrigin((o) => {
  if (o.x === origin.x && o.y === origin.y) return;
  Object.assign(origin, o);
  fitView();
  if (writings.size) reportCloseTargets();
});
