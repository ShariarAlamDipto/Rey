'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildDiagram, niceStep } = require('../src/main/graph/graph-figure');

const item = (o) => ({ id: 'i', kind: 'curve', expr: '', expr2: '', x: null, y: null, from: null, to: null, label: '', color: 'red', dashed: false,
  inequalities: [], shade: 'none', integer_points: false, objective: '', goal: 'none', points: [], of: '', matrix: [], ...o });

test('nice grid steps', () => {
  assert.strictEqual(niceStep(10), 1);
  assert.strictEqual(niceStep(14), 2);
  assert.strictEqual(niceStep(360), 50);
});

test('a transformation diagram: equal scales, both shapes, Rey names the matrix', () => {
  const r = buildDiagram({ x_min: -6, x_max: 6, y_min: -6, y_max: 6, angles: 'rad', items: [
    item({ id: 'A', kind: 'polygon', points: [[1, 1], [3, 1], [1, 2]], label: 'A', color: 'blue' }),
    item({ id: 'B', kind: 'transform', of: 'A', matrix: [[0, -1], [1, 0]], label: 'B', color: 'red' }),
  ] });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.drawing.width - 34 - 18, r.drawing.height - 14 - 26, 'square grid for a square range');
  assert.strictEqual(r.drawing.elements.filter((e) => e.t === 'path').length, 2);
  assert.ok(r.drawing.elements.some((e) => e.t === 'text' && e.role === 'tag' && e.text === 'B'));
  assert.match(r.facts.join(' '), /rotation of 90° anticlockwise about the origin/);
  assert.match(r.facts.join(' '), /\(-1, 1\), \(-1, 3\), \(-2, 1\)/);
});

test('a region diagram puts the shading under the lines', () => {
  const r = buildDiagram({ x_min: -1, x_max: 7, y_min: -1, y_max: 7, angles: 'rad', items: [item({ id: 'R', kind: 'region', shade: 'wanted', label: 'R', inequalities: [
    { original: 'x >= 0', solved_for: 'x', op: '>=', expr: '0' }, { original: 'y >= 1', solved_for: 'y', op: '>=', expr: '1' },
    { original: 'x + y <= 6', solved_for: 'y', op: '<=', expr: '6 - x' }] })] });
  const kinds = r.drawing.elements.filter((e) => e.t === 'fill' || e.t === 'path').map((e) => e.t);
  assert.strictEqual(kinds[0], 'fill');
  assert.match(r.facts.join(' '), /corners at/);
});

test('an unusable range is refused', () => {
  assert.strictEqual(buildDiagram({ x_min: 2, x_max: 2, y_min: 0, y_max: 1, angles: 'rad', items: [item({ expr: 'x' })] }).ok, false);
});

test('labels at the same point do not overlap', () => {
  const r = buildDiagram({ x_min: 0, x_max: 6, y_min: 0, y_max: 6, angles: 'rad', items: [
    item({ id: 'p', kind: 'point', x: 5, y: 1, label: '(5, 1)' }), item({ id: 'q', kind: 'point', x: 5, y: 1, label: 'max 17' })] });
  const notes = r.drawing.elements.filter((e) => e.role === 'note');
  assert.strictEqual(notes.length, 2);
  assert.ok(Math.abs(notes[0].y - notes[1].y) >= 12);
});
