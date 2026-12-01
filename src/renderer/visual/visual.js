// Floating visual card: renders a validated 3D model (Three.js) or 2D diagram (SVG) that
// Rey produced. Drag to rotate, scroll to zoom, click a part to ask about it. Parts named in
// the current spoken line are highlighted. Rendering is on demand; animations only while needed.
import * as THREE from '../../../node_modules/three/build/three.module.js';
import { Orbit } from '../studio/orbit.js';
import { buildModel, setFocus, disposeModel, FLAT_SHAPES } from '../common/scene-builder.js';
import { diagramPrimitive } from '../common/diagram-geometry.mjs';
import { buildFigure, setFigureFocus } from '../common/figure-builder.js';
import { heightScale } from '../common/figure-scale.mjs';
import { isAnimated } from '../common/animation.mjs';
import { pickOnScreen } from '../common/figure-pick.mjs';

const $ = (id) => document.getElementById(id);
const host = window.reyVisual;
const canvas = $('three');
const svg = $('diagram');
const labelsEl = $('labels');
const SVG_NS = 'http://www.w3.org/2000/svg';

let visual = null;
let selected = null;
let focusIds = [];
// 'figure' = an exact maths figure (points/edges/faces); rendered in the same 3D view as models.
const isThreeD = (v) => v?.kind === '3d' || v?.kind === 'figure';
const focusParts = (ids) => (visual?.kind === 'figure' ? setFigureFocus : setFocus)(model.meshes, ids);

// ---- 3D -------------------------------------------------------------------------
let renderer = null; // SVG-only cards never allocate a WebGL context.
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 100);
scene.add(new THREE.HemisphereLight('#ffffff', '#3a4050', 1.7));
const sun = new THREE.DirectionalLight('#ffffff', 1.8);
sun.position.set(3, 5, 4);
camera.add(sun);
scene.add(camera);
const orbit = new Orbit(camera);
orbit.reset();
orbit.minRadius = 0.5; // close enough to frame a small triangle in a wide figure
let model = null;
let autoRotateUntil = 0;
let looping = false;
const raycaster = new THREE.Raycaster();

// While Rey talks through a figure, the camera glides to the parts of the current step (the
// small upright triangle at the mast, then the triangle on the floor...) and back out at the end.
// Only the target and distance move; the angle the user turned it to is kept.
const GLIDE_MS = 600;
let glide = null;
let overview = null;
let userMovedView = false; // once the user turns or zooms the figure, Rey stops moving the camera

function glideTo(target, radius) {
  glide = { start: performance.now(), fromTarget: orbit.target.clone(), toTarget: target.clone(), fromRadius: orbit.spherical.radius, toRadius: radius };
  kick();
}

function stepGlide() {
  if (!glide) return;
  const t = Math.min(1, (performance.now() - glide.start) / GLIDE_MS);
  const e = t * t * (3 - 2 * t);
  orbit.target.lerpVectors(glide.fromTarget, glide.toTarget, e);
  orbit.spherical.radius = glide.fromRadius + (glide.toRadius - glide.fromRadius) * e;
  orbit.apply();
  if (t >= 1) glide = null;
}

function frameFigureFocus(ids) {
  if (visual?.kind !== 'figure' || !model || !overview || userMovedView) return;
  const box = new THREE.Box3();
  for (const id of ids) { const part = model.parts.get(id); if (part) box.expandByObject(part); }
  if (box.isEmpty()) { glideTo(new THREE.Vector3().fromArray(overview.target), overview.radius); return; }
  const size = Math.max(...box.getSize(new THREE.Vector3()).toArray(), 0.25);
  const fit = (size * 2.2) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(1, camera.aspect));
  glideTo(box.getCenter(new THREE.Vector3()), Math.min(overview.radius, Math.max(orbit.minRadius, fit)));
}

function needsLoop() {
  if (!model || canvas.hidden) return false;
  if (glide) return true;
  if (performance.now() < autoRotateUntil) return true;
  for (const p of model.parts.values()) if (isAnimated(p)) return true;
  return false;
}

function frame(t) {
  stepGlide();
  if (model) {
    if (performance.now() < autoRotateUntil) orbit.rotate(0.6, 0);
    model.parts.forEach((p) => {
      if (p.userData.animate === 'spin') p.rotation.y += 0.02;
      if (p.userData.animate === 'pulse') p.scale.setScalar(1 + Math.sin(t / 250) * 0.06);
    });
  }
  render();
  if (needsLoop()) requestAnimationFrame(frame); else looping = false;
}

function kick() {
  if (looping) { return; }
  if (needsLoop()) { looping = true; requestAnimationFrame(frame); } else render();
}

function render() {
  if (!renderer || !isThreeD(visual)) return;
  renderer.render(scene, camera);
  placeLabels();
}

function resize() {
  const r = $('stage').getBoundingClientRect();
  if (renderer) renderer.setSize(r.width, r.height, false);
  camera.aspect = r.width / Math.max(1, r.height);
  camera.updateProjectionMatrix();
  if (isThreeD(visual)) render();
}
new ResizeObserver(resize).observe($('stage'));

function show3d(v, preserveView = false) {
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    resize();
  }
  const nextModel = v.kind === 'figure' ? buildFigure(v.figure, 3) : buildModel(v.objects, 3);
  if (model) disposeModel(model.root);
  model = nextModel;
  scene.add(model.root);
  const labelData = v.kind === 'figure' ? model.labels : v.objects.filter((o) => o.label).map((o) => ({ id: o.id, text: o.label, kind: 'part' }));
  labelsEl.replaceChildren(...labelData.map((l, i) => {
    const s = document.createElement('span');
    s.textContent = l.text;
    s.dataset.id = l.id;
    s.dataset.index = String(i);
    s.className = `lbl-${l.kind}`;
    return s;
  }));
  focusParts(focusIds);
  // Rotatable means user-controlled, not continuously moving. Flat shapes start front-on
  // so an exact square is not initially mistaken for a perspective-skewed rectangle.
  if (!preserveView) {
    if (v.kind === 'figure' && v.figure.points.every((p) => p.z === 0)) {
      // A flat figure (bearings, plane geometry) starts looking down from just south, so North is up.
      fitFigureView(0.05, 0);
    } else if (v.kind === 'figure') {
      // Like a textbook's oblique drawing: front face almost straight on, seen a little from the
      // right and above, so depth recedes up and to the right.
      fitFigureView(1.12, 0.3);
    } else if (v.objects.every((o) => FLAT_SHAPES.includes(o.shape))) {
      const radius = Math.max(4.8, 3.6 / (2 * Math.tan(camera.fov * Math.PI / 360) * Math.max(0.1, camera.aspect)));
      orbit.fromJSON({ target: [0, 0, 0], radius, phi: Math.PI / 2, theta: 0 });
    } else orbit.reset();
  }
  glide = null;
  if (!preserveView) userMovedView = false;
  if (!preserveView || !overview) overview = v.kind === 'figure' ? orbit.toJSON() : null;
  autoRotateUntil = 0;
  kick();
}

/**
 * Opening view of a figure from the given angle, close enough to fill the card but with every
 * point and label in sight, and room at the bottom for the "Ask about this part" bar.
 */
function fitFigureView(phi, theta) {
  const pts = model.labels.map((l) => l.at.clone().applyMatrix4(model.root.matrixWorld));
  const sphere = new THREE.Sphere().setFromPoints(pts);
  const fov = THREE.MathUtils.degToRad(camera.fov) * Math.min(1, camera.aspect);
  orbit.fromJSON({ target: sphere.center.toArray(), radius: Math.max(orbit.minRadius, sphere.radius / Math.sin(fov / 2)), phi, theta });
  // Refine on screen: perspective makes the sphere estimate loose. Bounds are in NDC (-1..1).
  const LIMITS = { left: -0.86, right: 0.86, top: 0.8, bottom: -0.62 };
  for (let i = 0; i < 4; i++) {
    camera.updateMatrixWorld();
    const ndc = pts.map((p) => p.clone().project(camera));
    const minX = Math.min(...ndc.map((p) => p.x)); const maxX = Math.max(...ndc.map((p) => p.x));
    const minY = Math.min(...ndc.map((p) => p.y)); const maxY = Math.max(...ndc.map((p) => p.y));
    const scale = Math.max((maxX - minX) / (LIMITS.right - LIMITS.left), (maxY - minY) / (LIMITS.top - LIMITS.bottom), 0.2);
    // Move the target so the figure's centre lands on the middle of the allowed area.
    const shift = new THREE.Vector3(((minX + maxX) / 2 - (LIMITS.left + LIMITS.right) / 2), ((minY + maxY) / 2 - (LIMITS.top + LIMITS.bottom) / 2), 0);
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const halfH = orbit.spherical.radius * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    orbit.target.addScaledVector(right, shift.x * halfH * camera.aspect).addScaledVector(up, shift.y * halfH);
    orbit.spherical.radius = Math.max(orbit.minRadius, orbit.spherical.radius * scale);
    orbit.apply();
  }
}

const tmp = new THREE.Vector3();
function placeLabels() {
  if (!model || !isThreeD(visual)) return;
  const r = canvas.getBoundingClientRect();
  for (const el of labelsEl.children) {
    if (visual.kind === 'figure') {
      const l = model.labels[Number(el.dataset.index)];
      if (!l) continue;
      tmp.copy(l.at).applyMatrix4(model.root.matrixWorld).project(camera);
    } else {
      const part = model.parts.get(el.dataset.id);
      if (!part) continue;
      const box = new THREE.Box3().setFromObject(part);
      tmp.set((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2).project(camera);
    }
    el.style.left = `${((tmp.x + 1) / 2) * r.width}px`;
    el.style.top = `${((1 - tmp.y) / 2) * r.height - 4}px`;
    el.style.display = tmp.z > 1 ? 'none' : '';
    el.classList.toggle('focus', focusIds.includes(el.dataset.id) || selected === el.dataset.id);
  }
  declutterLabels();
}

/** Nudges overlapping labels apart vertically so every part name stays readable. */
function declutterLabels() {
  const items = [...labelsEl.children].filter((e) => e.style.display !== 'none')
    .map((e) => ({ e, x: parseFloat(e.style.left), y: parseFloat(e.style.top), w: e.offsetWidth, h: e.offsetHeight + 2 }))
    .sort((a, b) => a.y - b.y);
  for (let i = 0; i < items.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = items[i]; const b = items[j];
      if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < a.h) a.y = b.y + a.h;
    }
    items[i].e.style.top = `${items[i].y}px`;
  }
}

// Orbit with pointer; a click without movement picks a part.
let drag = null;
canvas.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY, moved: false, button: e.button };
  canvas.setPointerCapture(e.pointerId);
  autoRotateUntil = 0;
  glide = null; // the user's hand wins over a camera glide in progress
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  if (Math.hypot(dx, dy) > 3) { drag.moved = true; userMovedView = true; }
  if (drag.button === 1 || e.shiftKey) orbit.pan(dx, dy, canvas.clientHeight); else orbit.rotate(dx, dy);
  drag.x = e.clientX; drag.y = e.clientY;
  render();
});
canvas.addEventListener('pointerup', (e) => {
  if (drag && !drag.moved) pick3d(e);
  drag = null;
});
canvas.addEventListener('wheel', (e) => { e.preventDefault(); glide = null; userMovedView = true; orbit.zoom(e.deltaY > 0 ? 1.1 : 1 / 1.1); render(); }, { passive: false });

const toScreen = (v, r) => {
  const p = v.clone().applyMatrix4(model.root.matrixWorld).project(camera);
  return p.z > 1 ? null : { x: ((p.x + 1) / 2) * r.width, y: ((1 - p.y) / 2) * r.height };
};

/** A figure part by where it is on screen; the faces in front of it are only a fallback. */
function pickFigurePart(e, r) {
  const items = [];
  for (const it of model.pickables) {
    if (it.kind === 'edge') {
      const a = toScreen(it.a, r); const b = toScreen(it.b, r);
      if (a && b) items.push({ id: it.id, kind: 'edge', a, b });
    } else {
      const at = toScreen(it.at, r);
      if (at) items.push({ id: it.id, kind: it.kind, at });
    }
  }
  return pickOnScreen(items, e.clientX - r.left, e.clientY - r.top);
}

function pick3d(e) {
  if (!model) return;
  const r = canvas.getBoundingClientRect();
  const near = visual?.kind === 'figure' ? pickFigurePart(e, r) : null;
  if (near) { select(near); return; }
  raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const hit = raycaster.intersectObjects(model.meshes, false)[0];
  select(hit ? hit.object.userData.partId : null);
}

// ---- 2D diagram -------------------------------------------------------------------
function el(tag, attrs) {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  return n;
}

// ---- Drawing a new diagram in, like a teacher at a whiteboard ----------------------------
// Parts appear one after another: outlines are traced with a pen, then filled; lines and arrows
// draw from start to end; labels are written letter by letter. A part Rey starts talking about
// is drawn at once, so the picture follows the explanation.
const PEN_MS = 600;   // tracing one part
const PACE_MS = 800;  // the next part, when nothing in particular is being talked about
const TYPE_MS = 28;   // per letter of a label
let build = null;     // { pending: string[], timer }

function stopBuild() {
  if (build) clearInterval(build.timer);
  build = null;
}

function typeIn(node) {
  const full = node.dataset.full ?? node.textContent;
  node.dataset.full = full;
  node.textContent = '';
  node.classList.remove('unbuilt');
  let n = 0;
  const step = () => { if (!node.isConnected) return; node.textContent = full.slice(0, ++n); if (n < full.length) setTimeout(step, TYPE_MS); };
  step();
}

function penIn(node) {
  node.classList.remove('unbuilt');
  if (node.tagName === 'text') { typeIn(node); return; }
  const len = Math.ceil(typeof node.getTotalLength === 'function' ? node.getTotalLength() : 0) || 1;
  const marker = node.getAttribute('marker-end');
  const fill = node.getAttribute('fill-opacity');
  if (marker) node.removeAttribute('marker-end'); // the arrowhead lands when the line arrives
  if (fill) node.style.fillOpacity = '0';
  const pen = node.animate([{ strokeDasharray: len, strokeDashoffset: len }, { strokeDasharray: len, strokeDashoffset: 0 }], { duration: PEN_MS, easing: 'ease-in-out' });
  pen.onfinish = () => {
    if (marker) node.setAttribute('marker-end', marker);
    if (fill) node.animate([{ fillOpacity: 0 }, { fillOpacity: fill }], { duration: 300 }).onfinish = () => { node.style.fillOpacity = ''; };
  };
}

/** Draws one part (and then its label) if it hasn't been drawn yet. */
function drawPart(id) {
  if (!build) return;
  const i = build.pending.indexOf(id);
  if (i < 0) return;
  build.pending.splice(i, 1);
  const part = svg.querySelector(`.part[data-id="${CSS.escape(id)}"]`);
  const label = svg.querySelector(`text[data-label-for="${CSS.escape(id)}"]`);
  if (part) penIn(part);
  if (label) setTimeout(() => { if (label.isConnected) typeIn(label); }, part ? PEN_MS * 0.7 : 0);
  if (!build.pending.length) stopBuild();
}

function startBuild(ids) {
  stopBuild();
  build = { pending: [...ids], timer: setInterval(() => { if (build) drawPart(build.pending[0]); }, PACE_MS) };
  drawPart(ids[0]);
}

function showDiagram(v, previousIds) {
  stopBuild();
  // A new diagram is drawn in; an edit of the one already showing just pops its new parts in.
  const drawing = !v.objects.some((o) => previousIds.has(o.id)) && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  svg.replaceChildren(el('defs', {}));
  svg.firstChild.append(Object.assign(el('marker', { id: 'ah', viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' }), {}));
  svg.querySelector('marker').append(el('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#e2e8f0' }));
  const W = 1000; const H = 700;
  for (const o of v.objects) {
    const x = o.x * W; const y = o.y * H; const w = o.w * W; const h = o.h * H;
    let node;
    const primitive = diagramPrimitive(o);
    if (primitive) node = el(primitive.tag, { ...primitive.attrs, fill: o.color, 'fill-opacity': 0.85, stroke: o.color, 'stroke-width': 3 });
    else if (o.shape === 'line' || o.shape === 'arrow2d') node = el('line', { x1: x, y1: y, x2: x + w, y2: y + h, stroke: o.color, 'stroke-width': 5, 'stroke-linecap': 'round', ...(o.shape === 'arrow2d' ? { 'marker-end': 'url(#ah)' } : {}) });
    else if (o.shape === 'text') { node = el('text', { x, y }); node.textContent = o.label; node.setAttribute('fill', o.color); }
    if (!node) continue;
    node.classList.add('part');
    if (drawing) node.classList.add('unbuilt');
    else if (!previousIds.has(o.id)) node.classList.add('enter');
    node.dataset.id = o.id;
    node.addEventListener('click', () => select(o.id));
    svg.append(node);
    if (o.label && o.shape !== 'text') {
      const isLine = ['line', 'arrow2d'].includes(o.shape);
      const t = el('text', { x: isLine ? x + w / 2 : x, y: isLine ? y + h / 2 - 22 : y });
      t.textContent = o.label;
      t.dataset.labelFor = o.id;
      if (drawing) t.classList.add('unbuilt');
      svg.append(t);
    }
  }
  fitDiagram();
  applyDiagramFocus();
  if (drawing) startBuild(v.objects.map((o) => o.id).filter((id) => svg.querySelector(`.part[data-id="${CSS.escape(id)}"]`)));
}

/** Widens the view to everything drawn (labels often reach past the 1000x700 page), never narrows it. */
function fitDiagram() {
  const pad = 24;
  let box;
  try { box = svg.getBBox(); } catch { return; } // hidden-for-now parts still count (visibility, not display)
  const x1 = Math.min(0, box.x - pad); const y1 = Math.min(0, box.y - pad);
  const x2 = Math.max(1000, box.x + box.width + pad); const y2 = Math.max(700, box.y + box.height + pad);
  svg.setAttribute('viewBox', `${x1} ${y1} ${x2 - x1} ${y2 - y1}`);
}

function applyDiagramFocus() {
  const active = new Set([...focusIds, ...(selected ? [selected] : [])]);
  svg.querySelectorAll('.part').forEach((n) => {
    n.classList.toggle('glow', active.has(n.dataset.id));
    n.classList.toggle('dim', active.size > 0 && !active.has(n.dataset.id));
  });
}

// ---- Shared --------------------------------------------------------------------------
/** Display name of a part, or null. Figure parts are named by their ids (A, AB, ABCD...). */
function partName(id) {
  if (!id || !visual) return null;
  if (visual.kind === 'figure') return model?.parts.has(id) ? id.replace(/^N_/, 'North line at ') : null;
  const part = visual.objects.find((o) => o.id === id);
  return part ? (part.label || part.id) : null;
}

function select(id) {
  selected = id;
  const name = partName(id);
  $('pick').hidden = !name;
  $('pickName').textContent = name || '';
  if (isThreeD(visual) && model) { focusParts(id ? [id] : focusIds); render(); } else applyDiagramFocus();
}

/** The figure's check report: what Rey read from the diagram and whether the model matches it. */
function showChecks(v) {
  const box = $('checks');
  box.hidden = v.kind !== 'figure';
  if (v.kind !== 'figure') return;
  const rows = [
    ...(v.figure.solution || []).map((st, i) => ({ cls: 'step', text: `${i + 1}. ${st.working}${st.marks ? `  [${st.marks}]` : ''}` })),
    ...v.checks.map((c) => ({ cls: c.ok ? 'ok' : 'bad', text: `${c.ok ? '✓' : '✗'} ${c.text} — ${c.detail}` })),
    ...v.figure.assumptions.map((a) => ({ cls: 'note', text: `≈ Assumed: ${a}` })),
    ...v.figure.unreadable.map((a) => ({ cls: 'bad', text: `? Could not read: ${a}` })),
    ...(v.figure.asked ? [{ cls: 'note', text: `Question: ${v.figure.asked}` }] : []),
  ];
  $('checksSummary').textContent = v.summary;
  $('checksList').replaceChildren(...rows.map((r) => Object.assign(document.createElement('li'), { className: r.cls, textContent: r.text })));
  const problem = v.checks.some((c) => !c.ok) || v.figure.unreadable.length > 0;
  box.classList.toggle('failed', problem);
  box.open = problem;
}

/** Heights stretched for display are always said, so nobody reads lengths off the picture. */
function stretchNote(f) {
  const k = heightScale(f.points);
  return k > 1 ? ` · heights drawn ×${k}, not to scale` : '';
}

host.onShow(({ visual: v, canUndo }) => {
  const idsOf = (x) => (x?.kind === 'figure' ? x.figure.points.map((p) => p.id) : (x?.objects || []).map((o) => o.id));
  const previousIds = new Set(idsOf(visual));
  // Keep the camera only for an edit of the same model: every old part is still there and only a
  // few were added. A NEW figure that happens to reuse names like A, B, C gets its own view.
  const nextIds = idsOf(v);
  const isEdit = previousIds.size > 0 && [...previousIds].every((id) => nextIds.includes(id)) && nextIds.length - previousIds.size <= 4;
  const preserveView = isThreeD(visual) && visual.kind === v.kind && (v.kind === 'figure' ? isEdit : nextIds.some((id) => previousIds.has(id)));
  visual = v;
  selected = null;
  focusIds = [];
  $('pick').hidden = true;
  $('title').textContent = v.title;
  $('fidelity').textContent = v.kind === 'figure'
    ? `Rebuilt from the diagram · ${v.figure.unit ? `units: ${v.figure.unit}` : 'no units shown'}${stretchNote(v.figure)}`
    : `${v.basis === 'exact' ? 'Mathematical geometry' : v.basis === 'screen' ? 'Screen interpretation' : 'Teaching illustration'}${v.assumptions?.length ? ` · ${v.assumptions.join(' · ')}` : ''}`;
  showChecks(v);
  $('undoBtn').disabled = !canUndo;
  $('drawBtn').hidden = v.kind !== '3d';
  $('replayBtn').hidden = v.kind !== 'diagram';
  $('labelsBtn').hidden = !isThreeD(v);
  $('hint').textContent = isThreeD(v) ? 'Drag to rotate · scroll to zoom · click a part' : 'Click a part to ask about it';
  canvas.hidden = !isThreeD(v);
  // SVGElement does not reliably reflect the HTML `hidden` property. Change the
  // attribute itself, otherwise the initial <svg hidden> can stay invisible forever.
  svg.toggleAttribute('hidden', isThreeD(v));
  labelsEl.hidden = !isThreeD(v);
  if (isThreeD(v)) { stopBuild(); resize(); show3d(v, preserveView); } else { if (model) { disposeModel(model.root); model = null; } showDiagram(v, previousIds); }
});

host.onFocus((ids) => {
  focusIds = Array.isArray(ids) ? ids : [];
  for (const id of focusIds) drawPart(id); // what Rey is talking about is drawn now
  if (isThreeD(visual) && model) { focusParts(focusIds); frameFigureFocus(focusIds); render(); } else applyDiagramFocus();
});

$('labelsBtn').addEventListener('click', () => {
  const off = labelsEl.classList.toggle('off');
  $('labelsBtn').setAttribute('aria-pressed', String(!off));
});
$('replayBtn').addEventListener('click', () => { if (visual?.kind === 'diagram') showDiagram(visual, new Set()); });
$('undoBtn').addEventListener('click', () => host.undo());
$('drawBtn').addEventListener('click', () => host.openInStudio());
$('closeBtn').addEventListener('click', () => host.close());
$('askPart').addEventListener('click', () => {
  const name = partName(selected);
  if (name) host.askAboutPart({ id: selected, label: name });
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') host.close(); });

window.__visual = { get model() { return model; }, get visual() { return visual; }, camera, select }; // smoke test hook
