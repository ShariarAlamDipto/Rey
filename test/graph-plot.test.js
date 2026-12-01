'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { plotGraph, makeMapping, roots } = require('../src/main/graph/graph-plot');
const { sanitizeGraph } = require('../src/main/graph/graph-schema');

// A grid in a 1000x800 screenshot: x from -2 to 5 maps to px 100..800 (100 px per unit),
// y from -4 to 6 maps to py 700..200 (50 px per unit).
const AXES = { x1: { value: 0, px: 300 }, x2: { value: 4, px: 700 }, y1: { value: 0, px: 500 }, y2: { value: 4, px: 300 },
  plot: { left: 100, top: 200, right: 800, bottom: 700 } };
const SIZE = { width: 1000, height: 800 };
const item = (o) => ({ id: 'a', kind: 'curve', expr: '', expr2: '', x: null, y: null, from: null, to: null, label: '', color: 'red', dashed: false, ...o });
const graph = (items, angles = 'rad') => ({ axes: AXES, angles, items });
const near = (a, b, tol = 0.5) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test('the axis mapping covers the grid', () => {
  const { map } = makeMapping(AXES, SIZE);
  assert.deepStrictEqual([map.xMin, map.xMax, map.yMin, map.yMax], [-2, 5, -4, 6]);
  assert.deepStrictEqual(map.toPx(1, 2), [400, 400]);
});

test('bad axis readings are refused', () => {
  assert.strictEqual(makeMapping({ ...AXES, x2: { value: 0, px: 700 } }, SIZE).ok, false);
  assert.strictEqual(makeMapping({ ...AXES, x2: { value: 4, px: 305 } }, SIZE).ok, false);
  assert.strictEqual(makeMapping({ ...AXES, plot: { left: 100, top: 200, right: 3000, bottom: 700 } }, SIZE).ok, false);
});

test('a curve is drawn exactly through its points and clipped at the grid', () => {
  const res = plotGraph(graph([item({ expr: 'x^2 - 3x' })]), SIZE);
  const segs = res.byItem.get('a').primitives[0].segments;
  const pts = segs.flat();
  // (0,0) and (3,0) are on y = x^2 - 3x: pixels (300,500) and (600,500).
  assert.ok(pts.some(([x, y]) => Math.abs(x - 300) < 1 && Math.abs(y - 500) < 1));
  assert.ok(pts.some(([x, y]) => Math.abs(x - 600) < 1.5 && Math.abs(y - 500) < 1.5));
  assert.ok(pts.every(([, y]) => y >= 200 - 1e-6 && y <= 700 + 1e-6), 'stays inside the grid');
});

test('a curve with an asymptote is split, not joined across it', () => {
  const res = plotGraph(graph([item({ expr: '1/x' })]), SIZE);
  assert.ok(res.byItem.get('a').primitives[0].segments.length >= 2);
});

test('tangent: Rey computes the gradient itself', () => {
  const res = plotGraph(graph([item({ kind: 'tangent', expr: 'x^2', x: 1 })]), SIZE);
  assert.match(res.byItem.get('a').facts[0], /gradient of the tangent at x = 1\.0 is about 2\b/);
});

test('readings from x and from y, with guides and labels', () => {
  const fromX = plotGraph(graph([item({ kind: 'reading', expr: 'x^2 - 3x', x: 4 })]), SIZE).byItem.get('a');
  assert.match(fromX.facts[0], /When x = 4\.0, y is about 4\.0/);
  const fromY = plotGraph(graph([item({ kind: 'reading', expr: 'x^2 - 3x', y: 2 })]), SIZE).byItem.get('a');
  assert.match(fromY.facts[0], /x is about -0\.6 and 3\.6/);
  assert.ok(fromY.primitives.some((p) => p.kind === 'plot' && p.dashed));
});

test('intersections are solved numerically', () => {
  const res = plotGraph(graph([item({ kind: 'intersections', expr: 'x^2 - 3x', expr2: 'x + 1' })]), SIZE).byItem.get('a');
  // x^2 - 4x - 1 = 0 -> x = 2 ± √5 = -0.236, 4.236
  assert.match(res.facts[0], /-0\.2 and 4\.2/);
  const xs = roots((x) => x * x - 4 * x - 1, -2, 5);
  near(xs[0], 2 - Math.sqrt(5), 1e-9); near(xs[1], 2 + Math.sqrt(5), 1e-9);
});

test('trig graphs in degrees', () => {
  const deg = { ...AXES, x1: { value: 0, px: 100 }, x2: { value: 360, px: 820 }, plot: { left: 100, top: 200, right: 820, bottom: 700 } };
  const res = plotGraph({ axes: deg, angles: 'deg', items: [item({ kind: 'reading', expr: 'sin(x)', x: 30 })] }, SIZE).byItem.get('a');
  assert.match(res.facts[0], /y is about 0\.5/);
});

test('an item that cannot be drawn is reported, the rest still draw', () => {
  const res = plotGraph(graph([item({ expr: 'x^2' }), item({ id: 'b', kind: 'reading', expr: 'x^2', x: 40 }), item({ id: 'c', expr: 'x +* 2' })]), SIZE);
  assert.strictEqual(res.ok, true);
  assert.deepStrictEqual(res.errors.map((e) => e.id).sort(), ['b', 'c']);
});

test('sanitising keeps known kinds, unique ids and only real beat references', () => {
  const r = sanitizeGraph({ found: true, axes: AXES, angles: 'deg', notes: [], items: [item({ id: 'a', expr: 'x' }), item({ id: 'a', expr: 'x' }), { ...item({}), kind: 'eval' }],
    beats: [{ say: 'Draw it', show: ['a', 'zzz'] }] });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.graph.items.map((i) => i.id), ['a', 'a_']);
  assert.deepStrictEqual(r.graph.beats[0].show, ['a']);
  assert.strictEqual(r.graph.angles, 'deg');
  assert.strictEqual(sanitizeGraph({ found: false }).notFound, true);
  assert.strictEqual(sanitizeGraph({ found: true, axes: { x1: { value: 1, px: NaN } }, items: [] }).ok, false);
});
