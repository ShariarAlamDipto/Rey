// 3D Studio: rotate an object and draw directly on its surface with mouse or tablet pen.
// Interaction states: idle | drawing | erasing | orbiting | panning. One pointer owns a
// gesture; the camera never moves during a stroke. Rendering is on demand (idle = no work).
import * as THREE from '../../../node_modules/three/build/three.module.js';
import { Orbit } from './orbit.js';
import { Stroke, MAX_TOTAL_SAMPLES } from './surface-ink.js';
import { SHAPES, serializeProject, validateProject, MAX_STROKES, MAX_SEGMENTS } from './project.js';
import { History } from './history.js';
import { buildModel, disposeModel } from '../common/scene-builder.js';

const $ = (id) => document.getElementById(id);
const host = window.studioHost;
const canvas = $('view');
const marks = $('marks');
const SWATCHES = ['#ff4d6d', '#ffb547', '#4fd18b', '#4dabff', '#b07cff', '#ffffff', '#111111', '#ff8a3d', '#2ec4b6', '#e9ff70', '#ff70a6', '#8d99ae'];

// ---- Scene -----------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color('#1a1d25');
const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 100);
scene.add(new THREE.HemisphereLight('#ffffff', '#40465a', 1.6));
const sun = new THREE.DirectionalLight('#ffffff', 1.8);
sun.position.set(3, 5, 4);
camera.add(sun);
scene.add(camera);
const grid = new THREE.GridHelper(6, 12, '#3a4050', '#2a2f3b');
grid.position.y = -1.3;
scene.add(grid);
const orbit = new Orbit(camera);
orbit.reset();

// state.mesh is the object's root (turning it turns every part); ink is parented to the
// individual part mesh it was drawn on (state.parts, keyed by part id).
const state = {
  shape: 'torusKnot',
  color: '#c9ced9',
  sceneObjects: null, // multi-part model from Rey, or null for a built-in single shape
  title: '',
  mesh: null,
  parts: new Map(),
  meshes: [],
  strokes: [],
  mode: 'draw',
  spaceHeld: false,
  gesture: null,
  dirty: false,
  fileName: 'Untitled',
  pressureSeen: new Set(),
  lastPointerType: '',
};
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const history = new History(updateButtons);

// ---- Rendering & perf -------------------------------------------------------
let renderQueued = false;
const latencies = [];
let pendingInputTs = null;
let frames = 0;
let fpsWindowStart = performance.now();
let fps = 0;

function requestRender(inputTs = null) {
  if (inputTs !== null && pendingInputTs === null) pendingInputTs = inputTs;
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    const gesture = state.gesture;
    if (gesture?.type === 'drawing' && gesture.inkDirty) { gesture.stroke.render(partFor(gesture.stroke)); gesture.inkDirty = false; }
    renderer.render(scene, camera);
    const now = performance.now();
    if (pendingInputTs !== null) {
      latencies.push(now - pendingInputTs);
      if (latencies.length > 200) latencies.shift();
      pendingInputTs = null;
    }
    frames += 1;
    if (now - fpsWindowStart > 1000) { fps = (frames * 1000) / (now - fpsWindowStart); frames = 0; fpsWindowStart = now; updatePerf(); }
  });
}

function p95(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
}

function totalSamples() { return state.strokes.reduce((n, s) => n + s.sampleCount(), 0); }

function updatePerf() {
  const tris = state.meshes.reduce((n, m) => n + (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3, 0);
  $('perfInfo').textContent = `${Math.round(fps)} fps while active · ${tris.toLocaleString()} tris · ${totalSamples().toLocaleString()} ink samples · ink latency p95 ${p95(latencies).toFixed(0)} ms`;
}

function resize() {
  const r = canvas.parentElement.getBoundingClientRect();
  renderer.setSize(r.width, r.height, false);
  marks.width = r.width; marks.height = r.height;
  camera.aspect = r.width / Math.max(1, r.height);
  camera.updateProjectionMatrix();
  requestRender();
}
new ResizeObserver(resize).observe(canvas.parentElement);

// ---- Object -----------------------------------------------------------------
function clearObject() {
  for (const s of state.strokes) s.dispose();
  state.strokes = [];
  if (state.mesh) disposeModel(state.mesh);
  state.mesh = null;
  state.parts = new Map();
  state.meshes = [];
}

/** Built-in single shape (part id "object"). */
function setObject(shape, { color = state.color, rotation = [0, 0, 0] } = {}) {
  clearObject();
  const part = new THREE.Mesh(SHAPES[shape].make(), new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 }));
  part.userData.partId = 'object';
  const root = new THREE.Group();
  root.add(part);
  root.rotation.set(...rotation);
  Object.assign(state, { mesh: root, parts: new Map([['object', part]]), meshes: [part], shape, color, sceneObjects: null, title: '' });
  scene.add(root);
  $('shape').value = shape;
  clearMarks();
  requestRender();
  updatePerf();
}

/** A multi-part model made by Rey (validated visual objects). */
function setScene(objects, { title = '', rotation = [0, 0, 0] } = {}) {
  clearObject();
  const model = buildModel(objects, 2.6);
  model.root.rotation.set(...rotation);
  Object.assign(state, { mesh: model.root, parts: new Map(), meshes: model.meshes, sceneObjects: objects, title });
  // A part may consist of several meshes (e.g. arrow); ink attaches to the mesh it touches.
  const meshCounts = new Map();
  model.meshes.forEach((m) => { const id = m.userData.partId; const i = meshCounts.get(id) || 0; meshCounts.set(id, i + 1); m.userData.meshKey = `${id}#${i}`; state.parts.set(m.userData.meshKey, m); });
  scene.add(model.root);
  clearMarks();
  requestRender();
  updatePerf();
}

const partKey = (m) => m.userData.meshKey || m.userData.partId;

// ---- Picking ------------------------------------------------------------------
function setRay(ev) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
}

/** Nearest visible hit on any part, in that part's local space. */
function pickSurface(ev) {
  setRay(ev);
  const hit = raycaster.intersectObjects(state.meshes, false)[0];
  if (!hit || !hit.face) return null;
  const local = hit.object.worldToLocal(hit.point.clone());
  return { local, normal: hit.face.normal.clone(), meshId: partKey(hit.object) };
}

/** Stroke under the pointer, only if it is in front of the surface (visible). */
function pickStroke(ev) {
  setRay(ev);
  const inkMeshes = state.strokes.flatMap((s) => s.meshes);
  const hits = raycaster.intersectObjects([...state.meshes, ...inkMeshes], false);
  const surfaceDist = hits.find((h) => !h.object.userData.strokeId)?.distance ?? Infinity;
  const ink = hits.find((h) => h.object.userData.strokeId && h.distance <= surfaceDist + 0.01);
  return ink ? state.strokes.find((s) => s.id === ink.object.userData.strokeId) : null;
}

// ---- Strokes & history ops ------------------------------------------------------
const partFor = (stroke) => state.parts.get(stroke.meshId) || state.meshes[0];
function addStrokes(list) { for (const s of list) { state.strokes.push(s); s.render(partFor(s)); } markDirty(); }
function removeStrokes(list) {
  const ids = new Set(list.map((s) => s.id));
  for (const s of list) s.dispose();
  state.strokes = state.strokes.filter((s) => !ids.has(s.id));
  markDirty();
}
const samplesIn = (list) => list.reduce((n, s) => n + s.sampleCount(), 0); // what undo keeps alive
const addOp = (list) => ({ apply: () => addStrokes(list), revert: () => removeStrokes(list), cost: samplesIn(list) });
const eraseOp = (list) => ({ apply: () => removeStrokes(list), revert: () => addStrokes(list), cost: samplesIn(list) });
function rotateOp(from, to) {
  const set = (r) => { state.mesh.rotation.set(...r); markDirty(); };
  return { apply: () => set(to), revert: () => set(from) };
}

function markDirty() {
  state.dirty = true;
  $('fileName').textContent = `${state.fileName} •`;
  clearMarks();
  requestRender();
  updatePerf();
}

function updateButtons() {
  $('undoBtn').disabled = !history.canUndo;
  $('redoBtn').disabled = !history.canRedo;
}

// ---- Pointer input --------------------------------------------------------------
function brush() {
  return { color: $('color').value, size: Number($('size').value), opacity: Number($('opacity').value) / 100 };
}

function notePointer(ev) {
  if (ev.pointerType !== state.lastPointerType) state.lastPointerType = ev.pointerType;
  if (ev.pointerType === 'pen' && ev.buttons & 1) state.pressureSeen.add(Math.round(ev.pressure * 100));
  const meaningful = state.pressureSeen.size > 3;
  const text = ev.pointerType === 'pen'
    ? (meaningful ? 'Pen · pressure detected' : 'Pen · no pressure data yet (constant width)')
    : ev.pointerType === 'mouse' ? 'Mouse · constant width' : `${ev.pointerType} input`;
  $('inputInfo').textContent = `Input: ${text}`;
}

function effectiveMode(ev) {
  if (ev.button === 2) return 'orbit';
  if (ev.button === 1) return 'pan';
  if (state.spaceHeld || state.mode === 'orbit') return ev.shiftKey ? 'pan' : 'orbit';
  return state.mode;
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('pointerdown', (ev) => {
  if (state.gesture) return; // one pointer owns a gesture
  ev.preventDefault();
  notePointer(ev);
  try { canvas.setPointerCapture(ev.pointerId); } catch { /* pointer no longer active; gesture still ends on pointerup */ }
  const mode = effectiveMode(ev);
  const g = { pointerId: ev.pointerId, x: ev.clientX, y: ev.clientY, type: mode };
  if (mode === 'draw') {
    g.sampleBudget = MAX_TOTAL_SAMPLES - totalSamples();
    const segmentBudget = MAX_SEGMENTS - state.strokes.reduce((n, s) => n + s.segments.filter((seg) => seg.length).length, 0);
    if (g.sampleBudget <= 0 || segmentBudget <= 0 || state.strokes.length >= MAX_STROKES) { message('Ink limit reached for this project.'); return; }
    const b = brush();
    g.stroke = new Stroke({ id: crypto.randomUUID(), ...b, maxSegments: segmentBudget, usePressure: $('pressure').checked && ev.pointerType === 'pen' });
    g.type = 'drawing';
    addSampleFrom(g, ev);
  } else if (mode === 'erase') {
    g.type = 'erasing';
    g.erased = [];
    eraseAt(g, ev);
  } else if (mode === 'pan') {
    g.type = 'panning';
  } else {
    g.type = 'orbiting';
    document.body.classList.add('orbiting');
  }
  state.gesture = g;
  clearMarks();
});

function addSampleFrom(g, ev) {
  if (g.stroke.sampleCount() >= g.sampleBudget) return;
  const hit = pickSurface(ev);
  if (!hit) { g.stroke.breakSegment(); return; }
  // A stroke belongs to the part it started on; crossing onto another part is a gap.
  if (!g.stroke.meshId) g.stroke.meshId = hit.meshId;
  if (hit.meshId !== g.stroke.meshId) { g.stroke.breakSegment(); return; }
  const pressure = ev.pointerType === 'pen' ? ev.pressure : 0.5;
  g.stroke.addSample(hit.local, hit.normal, pressure);
}

function eraseAt(g, ev) {
  const s = pickStroke(ev);
  if (!s) return;
  removeStrokes([s]);
  g.erased.push(s);
}

canvas.addEventListener('pointermove', (ev) => {
  moveBrushCursor(ev);
  const g = state.gesture;
  if (!g || ev.pointerId !== g.pointerId) return;
  notePointer(ev);
  const samples = typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : [];
  const events = samples.length ? samples : [ev];
  if (g.type === 'drawing') {
    if (!(ev.buttons & 1)) return; // pen hover or button released: no ink
    for (const e of events) addSampleFrom(g, e);
    g.inkDirty = true;
    requestRender(ev.timeStamp);
  } else if (g.type === 'erasing') {
    for (const e of events) eraseAt(g, e);
  } else if (g.type === 'orbiting') {
    orbit.rotate(ev.clientX - g.x, ev.clientY - g.y);
    requestRender();
  } else if (g.type === 'panning') {
    orbit.pan(ev.clientX - g.x, ev.clientY - g.y, canvas.clientHeight);
    requestRender();
  }
  g.x = ev.clientX; g.y = ev.clientY;
});

function endGesture() {
  const g = state.gesture;
  if (!g) return;
  state.gesture = null;
  document.body.classList.remove('orbiting');
  if (g.type === 'drawing') {
    if (g.stroke.sampleCount() > 0) {
      state.strokes.push(g.stroke);
      g.stroke.render(partFor(g.stroke));
      history.push(addOp([g.stroke]));
      markDirty();
    } else {
      g.stroke.dispose();
    }
  } else if (g.type === 'erasing' && g.erased.length) {
    history.push(eraseOp(g.erased));
  }
  try { canvas.releasePointerCapture(g.pointerId); } catch { /* capture already released */ }
  requestRender();
}

canvas.addEventListener('pointerup', (ev) => { if (state.gesture?.pointerId === ev.pointerId) endGesture(); });
canvas.addEventListener('pointercancel', endGesture);
canvas.addEventListener('lostpointercapture', endGesture);
window.addEventListener('blur', () => { endGesture(); state.spaceHeld = false; });
canvas.addEventListener('pointerleave', () => { $('brushCursor').hidden = true; });

canvas.addEventListener('wheel', (ev) => {
  ev.preventDefault();
  if (state.gesture?.type === 'drawing') return;
  orbit.zoom(ev.deltaY > 0 ? 1.1 : 1 / 1.1);
  clearMarks();
  requestRender();
}, { passive: false });

function moveBrushCursor(ev) {
  const c = $('brushCursor');
  const drawing = (state.mode === 'draw' && !state.spaceHeld) || state.gesture?.type === 'drawing';
  c.hidden = !drawing;
  if (!drawing) return;
  const r = canvas.getBoundingClientRect();
  const size = Math.max(4, Number($('size').value) * 1.4);
  Object.assign(c.style, { left: `${ev.clientX - r.left}px`, top: `${ev.clientY - r.top}px`, width: `${size}px`, height: `${size}px` });
}

// ---- Keyboard -------------------------------------------------------------------
const typing = () => ['TEXTAREA', 'INPUT', 'SELECT'].includes(document.activeElement?.tagName);
window.addEventListener('keydown', (ev) => {
  if (ev.ctrlKey && ev.key.toLowerCase() === 'z' && !typing()) { ev.preventDefault(); if (ev.shiftKey) history.redo(); else history.undo(); return; }
  if (ev.ctrlKey && ev.key.toLowerCase() === 'y' && !typing()) { ev.preventDefault(); history.redo(); return; }
  if (ev.ctrlKey && ev.key.toLowerCase() === 's') { ev.preventDefault(); save(ev.shiftKey); return; }
  if (ev.ctrlKey && ev.key.toLowerCase() === 'o') { ev.preventDefault(); open(); return; }
  if (typing() || ev.ctrlKey || ev.altKey) return;
  if (ev.code === 'Space' && !ev.repeat && state.gesture?.type !== 'drawing') { ev.preventDefault(); state.spaceHeld = true; document.body.classList.add('mode-orbit'); }
  if (ev.key === 'b') setMode('draw');
  if (ev.key === 'e') setMode('erase');
  if (ev.key === 'o') setMode('orbit');
});
window.addEventListener('keyup', (ev) => {
  if (ev.code === 'Space') { state.spaceHeld = false; document.body.classList.toggle('mode-orbit', state.mode === 'orbit'); }
});

function setMode(mode) {
  if (state.gesture) endGesture();
  state.mode = mode;
  document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  document.body.classList.toggle('mode-orbit', mode === 'orbit');
  document.body.classList.toggle('mode-erase', mode === 'erase');
}

// ---- Toolbar ------------------------------------------------------------------
for (const [key, def] of Object.entries(SHAPES)) $('shape').append(new Option(def.label, key));
for (const c of SWATCHES) {
  const b = document.createElement('button');
  b.style.background = c;
  b.title = c;
  b.addEventListener('click', () => { $('color').value = c; });
  $('swatches').append(b);
}
document.querySelectorAll('.tool').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
document.querySelectorAll('[data-orbit]').forEach((b) => b.addEventListener('click', () => {
  const step = 40;
  const d = { left: [-step, 0], right: [step, 0], up: [0, -step], down: [0, step] }[b.dataset.orbit];
  orbit.rotate(d[0], d[1]); clearMarks(); requestRender();
}));
$('resetView').addEventListener('click', () => { orbit.reset(); clearMarks(); requestRender(); });
$('zoomIn').addEventListener('click', () => { orbit.zoom(1 / 1.15); clearMarks(); requestRender(); });
$('zoomOut').addEventListener('click', () => { orbit.zoom(1.15); clearMarks(); requestRender(); });
$('turnObject').addEventListener('click', () => {
  const from = state.mesh.rotation.toArray().slice(0, 3);
  const to = [from[0], from[1] + Math.PI / 4, from[2]];
  const op = rotateOp(from, to);
  op.apply();
  history.push(op);
});
$('clearInk').addEventListener('click', () => {
  if (!state.strokes.length) return;
  const all = [...state.strokes];
  removeStrokes(all);
  history.push(eraseOp(all));
});
$('undoBtn').addEventListener('click', () => history.undo());
$('redoBtn').addEventListener('click', () => history.redo());
$('newBtn').addEventListener('click', async () => {
  if (state.dirty && !window.confirm('Discard unsaved changes and start a new object?')) return;
  await host.newProject();
  setObject($('shape').value);
  orbit.reset();
  history.clear();
  setFile('Untitled', false);
});
$('saveBtn').addEventListener('click', () => save(false));
$('saveAsBtn').addEventListener('click', () => save(true));
$('openBtn').addEventListener('click', open);
$('exportBtn').addEventListener('click', async () => {
  const r = await host.exportPng(snapshot());
  if (r.ok) message(`Exported ${r.path}`); else if (r.error !== 'cancelled') message(`Export failed: ${r.error}`);
});
$('introClose').addEventListener('click', () => {
  $('intro').hidden = true;
  try { localStorage.setItem('introSeen', '1'); } catch { /* storage unavailable */ }
});
try { if (localStorage.getItem('introSeen')) $('intro').hidden = true; } catch { /* storage unavailable */ }

function message(text) {
  $('message').textContent = text;
  clearTimeout(message.timer);
  message.timer = setTimeout(() => { $('message').textContent = ''; }, 6000);
}

function setFile(name, dirty) {
  state.fileName = name;
  state.dirty = dirty;
  $('fileName').textContent = dirty ? `${name} •` : name;
  document.title = `${name} · Rey 3D Studio`;
}

function snapshot() {
  renderer.render(scene, camera);
  return canvas.toDataURL('image/png');
}

// ---- Save / open ----------------------------------------------------------------
async function save(saveAs) {
  if (state.gesture) endGesture();
  const json = serializeProject({
    shape: state.shape,
    color: state.color,
    sceneObjects: state.sceneObjects,
    title: state.title,
    rotation: state.mesh.rotation.toArray().slice(0, 3),
    camera: orbit.toJSON(),
    strokes: state.strokes.map((s) => s.toJSON()),
  });
  const r = await host.save(json, saveAs);
  if (r.ok) { setFile(r.path.split(/[\\/]/).pop(), false); message('Saved.'); } else if (r.error !== 'cancelled') message(`Save failed: ${r.error}`);
}

async function open() {
  if (state.dirty && !window.confirm('Discard unsaved changes and open another project?')) return;
  const r = await host.open();
  if (!r.ok) { if (r.error !== 'cancelled') message(`Open failed: ${r.error}`); return; }
  let data;
  try { data = JSON.parse(r.json); } catch { message('That file is damaged (not valid JSON).'); return; }
  const v = validateProject(data, { maxSamples: MAX_TOTAL_SAMPLES });
  if (!v.ok) { message(v.error); return; }
  const p = v.project;
  if (p.staleInk && p.strokes.length) { message('Geometry revision differs. Ink was not applied to another surface; the original project is unchanged.'); return; }
  const accepted = await host.acceptOpen(r.token);
  if (!accepted.ok) { message(accepted.error); return; }
  try {
    if (p.sceneObjects) setScene(p.sceneObjects, { title: p.title, rotation: p.object.rotation });
    else setObject(p.object.shape, { color: p.object.color, rotation: p.object.rotation });
  } catch {
    await host.newProject(); // A failed render must never become an implicit overwrite destination.
    message('Could not render this project. Save As is required; the original file is unchanged.');
    return;
  }
  orbit.fromJSON(p.camera);
  addStrokes(p.strokes.map((s) => new Stroke(s)));
  history.clear();
  setFile(r.path.split(/[\\/]/).pop(), false);
  if (p.staleInk) message('This project was saved with a different geometry version; ink may not line up exactly.');
}

// ---- Ask AI ---------------------------------------------------------------------
function clearMarks() {
  const ctx = marks.getContext('2d');
  ctx.clearRect(0, 0, marks.width, marks.height);
}

function drawAnswerMarks(annotations) {
  const ctx = marks.getContext('2d');
  clearMarks();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ffd166';
  ctx.fillStyle = '#ffd166';
  ctx.font = '500 14px "Instrument Sans", "Segoe UI", sans-serif';
  annotations.forEach((a, i) => {
    const x = a.x * marks.width;
    const y = a.y * marks.height;
    ctx.beginPath();
    if (a.kind === 'box') ctx.strokeRect(x - (a.w * marks.width) / 2, y - (a.h * marks.height) / 2, a.w * marks.width, a.h * marks.height);
    else ctx.ellipse(x, y, Math.max(16, (a.w * marks.width) / 2), Math.max(16, (a.h * marks.height) / 2), 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillText(`${i + 1}${a.label ? ` ${a.label}` : ''}`, x + 18, y - 18);
  });
}

$('askBtn').addEventListener('click', async () => {
  const q = $('askText').value.trim();
  if (!q) return;
  $('askBtn').disabled = true;
  $('askAnswer').textContent = 'Thinking…';
  try {
    const r = await host.ask(q, snapshot());
    if (!r.ok) { $('askAnswer').textContent = r.error; return; }
    $('askAnswer').textContent = [r.reply.speech, r.reply.details].filter(Boolean).join('\n\n');
    drawAnswerMarks(r.reply.annotations);
  } catch (err) {
    $('askAnswer').textContent = `Could not ask: ${err.message}`;
  } finally {
    $('askBtn').disabled = false;
  }
});

// ---- Boot -----------------------------------------------------------------------
host.newProject();
setObject(state.shape);

// "Draw on it" from one of Rey's 3D visuals.
host.onScene(async ({ title, objects }) => {
  if (state.dirty && !window.confirm('Replace the current object with Rey\'s model? Unsaved ink will be lost.')) return;
  await host.newProject();
  setScene(objects, { title });
  orbit.reset();
  history.clear();
  setFile(title || 'Rey model', true);
  message('Draw directly on any part. Hold Space or right-drag to rotate.');
});
updateButtons();
resize();
window.__studio = { state, orbit, history, camera, serializeProject, validateProject, setScene, partFor }; // used by the automated smoke test
