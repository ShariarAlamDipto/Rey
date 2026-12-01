'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { compileShapeRequest } = require('../src/main/shape-request');
const { sanitizeVisual, summarizeVisual } = require('../src/main/visual-schema');
const { sanitizeReply } = require('../src/main/reply-schema');
const part = (p = {}) => ({ id: 'part', shape: 'square', x: 0, y: 0, z: 0, w: 2, h: 7, d: 3, rx: 0, ry: 0, rz: 0, color: '#60a5fa', label: '', animate: 'none', ...p });
const near = (a, b, epsilon = 1e-6) => assert.ok(Math.abs(a - b) < epsilon, `${a} != ${b}`);
const rendererModule = (name) => import(pathToFileURL(path.resolve(__dirname, '../src/renderer/common', name)).href);

test('reported request builds an exact local triangle and square, with no desktop task', () => {
  const r = compileShapeRequest('Draw a triangle and a perfect square.');
  assert.equal(r.visual.kind, 'diagram');
  assert.deepEqual(r.visual.objects.map((o) => o.shape), ['triangle', 'square']);
  assert.equal(r.visual.basis, 'exact');
  assert.equal(r.task, '');
  const square = r.visual.objects[1];
  near(square.w * 1000, square.h * 700);
});

test('rotatable mathematical faces are not replaced by pyramids or boxes', () => {
  const r = compileShapeRequest('Make me a 3D triangle and a perfect square');
  assert.equal(r.visual.kind, '3d');
  assert.deepEqual(r.visual.objects.map((o) => o.shape), ['triangle', 'square']);
  near(r.visual.objects[0].h, r.visual.objects[0].w * Math.sqrt(3) / 2);
  near(r.visual.objects[1].h, r.visual.objects[1].w);
});

test('direct solids and colors compile but unsupported constraints and screen references do not', () => {
  const r = compileShapeRequest('Create a red cube and a blue triangular prism');
  assert.equal(r.visual.kind, '3d');
  assert.deepEqual(r.visual.objects.map((o) => o.color), ['#ef4444', '#3b82f6']);
  assert.equal(compileShapeRequest('Draw a square in red').visual.objects[0].color, '#ef4444');
  assert.equal(compileShapeRequest('Draw a triangle and blue square').visual.objects[0].color, '#60a5fa');
  assert.equal(compileShapeRequest('Draw a square in red and a triangle').visual.objects[1].color, '#fbbf24');
  for (const q of ["Don't draw a square", 'Draw a square like this image', 'Make a triangle from the diagram on screen', 'Draw a square of side 5 cm', 'Explain the square', 'Make it wider', 'Draw five circles']) {
    assert.equal(compileShapeRequest(q), null, q);
  }
});

test('SVG constructors enforce square and equilateral triangle in shared physical units', async () => {
  const { diagramPrimitive } = await rendererModule('diagram-geometry.mjs');
  const square = diagramPrimitive(part({ x: 0.5, y: 0.5, w: 0.3, h: 0.1 }));
  assert.equal(square.tag, 'rect');
  assert.equal(square.attrs.rx, 0);
  near(square.attrs.width, square.attrs.height);
  const tri = diagramPrimitive(part({ shape: 'triangle', x: 0.5, y: 0.5, w: 0.3 }));
  const pts = tri.attrs.points.split(' ').map((p) => p.split(',').map(Number));
  const edges = pts.map((p, i) => Math.hypot(p[0] - pts[(i + 1) % 3][0], p[1] - pts[(i + 1) % 3][1]));
  edges.forEach((e) => near(e, 300));
  const circle = diagramPrimitive(part({ shape: 'circle', w: 0.3 }));
  assert.equal(circle.tag, 'circle');
  near(circle.attrs.r, 150);
});

test('3D meshes enforce exact shape dimensions even if proposed h/d are inconsistent', async () => {
  const { buildPart, disposeModel } = await rendererModule('scene-builder.js');
  for (const shape of ['square', 'cube', 'triangle', 'triangularPrism', 'circle']) {
    const mesh = buildPart(part({ shape }));
    mesh.geometry.computeBoundingBox();
    const b = mesh.geometry.boundingBox;
    near(b.max.x - b.min.x, 2);
    near(b.max.y - b.min.y, shape === 'triangle' || shape === 'triangularPrism' ? Math.sqrt(3) : 2);
    if (shape === 'cube') near(b.max.z - b.min.z, 2);
    if (shape === 'triangularPrism') near(b.max.z - b.min.z, 3);
    if (shape === 'triangle') {
      const a = mesh.geometry.attributes.position;
      const points = Array.from({ length: a.count }, (_, i) => [a.getX(i), a.getY(i)]);
      assert.equal(points.length, 3);
      points.forEach((p, i) => near(Math.hypot(p[0] - points[(i + 1) % 3][0], p[1] - points[(i + 1) % 3][1]), 2));
    }
    disposeModel(mesh);
  }
});

test('new flat shapes remain double-sided and attached to stable part ids', async () => {
  const { buildPart, disposeModel } = await rendererModule('scene-builder.js');
  for (const shape of ['square', 'triangle', 'circle']) {
    const mesh = buildPart(part({ shape, id: 'selected' }));
    assert.equal(mesh.material.side, 2); // THREE.DoubleSide
    assert.equal(mesh.userData.partId, 'selected');
    disposeModel(mesh);
  }
});

test('unsupported/incomplete scenes are rejected rather than silently dropping parts', () => {
  assert.equal(sanitizeVisual({ kind: '3d', objects: [part(), part({ id: 'bad', shape: 'runJavaScript' })] }), null);
  const r = sanitizeReply({ beats: [{ say: 'Here it is.', marks: [], focus: [] }], visual: { kind: '3d', objects: [part({ shape: 'unsupported' })] } });
  assert.equal(r.ok, false);
  assert.match(r.error, /^Visual:/);
  assert.equal(sanitizeVisual({ kind: '3d', objects: Array.from({ length: 41 }, (_, i) => part({ id: `p${i}` })) }), null);
});

test('follow-up scene summary preserves rotations, animation and declared assumptions', () => {
  const v = sanitizeVisual({ kind: '3d', basis: 'screen', assumptions: ['Depth is inferred.'], objects: [part({ rx: 90, ry: 30, rz: 15 })] });
  const s = JSON.parse(summarizeVisual(v));
  assert.equal(s.basis, 'screen');
  assert.deepEqual(s.objects[0].slice(10), [90, 30, 15, 'none']);
  assert.deepEqual(s.assumptions, ['Depth is inferred.']);
});

test('new 3D primitives survive editable project round-trip and duplicate ids are rejected', async () => {
  const { serializeProject, validateProject } = await import(pathToFileURL(path.resolve(__dirname, '../src/renderer/studio/project.js')).href);
  const scene = compileShapeRequest('Draw a rotatable triangle and square').visual;
  const data = JSON.parse(serializeProject({ shape: 'box', color: '#ffffff', rotation: [0, 0, 0], camera: { target: [0, 0, 0], radius: 5, phi: 1, theta: 1 }, strokes: [], sceneObjects: scene.objects }));
  const saved = validateProject(data);
  assert.equal(saved.ok, true);
  assert.deepEqual(saved.project.sceneObjects.map((o) => o.shape), ['triangle', 'square']);
  data.scene.objects[1].id = data.scene.objects[0].id;
  assert.equal(validateProject(data).ok, false);
});

test('provider entry uses local geometry for direct shapes, with no CLI dependency', async () => {
  const { askProvider } = require('../src/main/providers');
  const result = await askProvider({ question: 'Draw a triangle and a perfect square', provider: 'not-a-provider', visualSummary: '{"kind":"diagram"}', settings: {}, cwd: __dirname });
  assert.equal(result.ok, true);
  assert.equal(result.meta.provider, 'local-geometry');
  assert.equal(result.reply.visual.objects.length, 2);
});
