'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { wantsGraphDrawing } = require('../src/main/graph/graph-prompt');
const { graphBeats, toOverlay } = require('../src/main/graph/graph-flow');
const { plotGraph } = require('../src/main/graph/graph-plot');

const img = { hasImage: true };

test('graph drawing requests need a screen and graph words', () => {
  for (const q of ['draw y = 2x + 1 on the graph', 'draw a tangent to the curve at x = 2', 'use the graph to solve x^2 - 3x = 2',
    'plot the points on the grid', 'estimate the gradient of the curve at x = 1', 'draw the graph of y = x^2 - 3x']) {
    assert.ok(wantsGraphDrawing(q, img), q);
  }
  assert.strictEqual(wantsGraphDrawing('draw the graph of y = x^2', { hasImage: false }), false);
  assert.strictEqual(wantsGraphDrawing('make this graph 3d', img), false);
  assert.strictEqual(wantsGraphDrawing('what does this graph show', img), false);
  assert.strictEqual(wantsGraphDrawing('solve x^2 = 9', img), false);
});

const AXES = { x1: { value: 0, px: 300 }, x2: { value: 4, px: 700 }, y1: { value: 0, px: 500 }, y2: { value: 4, px: 300 }, plot: { left: 100, top: 200, right: 800, bottom: 700 } };
const SIZE = { width: 1000, height: 800 };
const item = (o) => ({ id: 'c', kind: 'curve', expr: 'x^2 - 3x', expr2: '', x: null, y: null, from: null, to: null, label: '', color: 'red', dashed: false, ...o });

test('beats draw their items, then Rey says the computed values', () => {
  const graph = { axes: AXES, angles: 'rad', notes: [], items: [item({}), item({ id: 'r', kind: 'reading', y: 2, color: 'green' })],
    beats: [{ say: 'Here is the curve.', show: ['c'] }, { say: 'Now read across from y = 2.', show: ['r'] }] };
  const plotted = plotGraph(graph, SIZE);
  const beats = graphBeats(graph, plotted, (id) => [id]);
  assert.deepStrictEqual(beats.map((b) => b.say), ['Here is the curve.', 'Now read across from y = 2.', 'y = 2.0 when x is about -0.6 and 3.6.']);
  assert.deepStrictEqual(beats.map((b) => b.overlay), [['c'], ['r'], []]);
});

test('items no beat mentions are drawn with the first line; failures are said', () => {
  const graph = { axes: AXES, angles: 'rad', notes: [], items: [item({}), item({ id: 'bad', kind: 'reading', x: 40 })], beats: [{ say: 'Done.', show: [] }] };
  const beats = graphBeats(graph, plotGraph(graph, SIZE), (id) => [id]);
  assert.deepStrictEqual(beats[0].overlay, ['c']);
  assert.match(beats[beats.length - 1].say, /could not draw one part: that reading is off the grid/);
});

test('image pixels map to the display, including a selected region', () => {
  const display = { bounds: { x: 0, y: 0, width: 2000, height: 1600 } };
  const [plot] = toOverlay([{ kind: 'plot', segments: [[[0, 0], [1000, 800]]], color: 'red', dashed: false, label: '' }], SIZE, display, null);
  assert.deepStrictEqual(plot.segments[0], [[0, 0], [2000, 1600]]);
  const [cross] = toOverlay([{ kind: 'cross', at: [500, 400], color: 'blue', label: 'x' }], SIZE, display, { x: 100, y: 50, width: 500, height: 400 });
  assert.deepStrictEqual([cross.cx, cross.cy], [350, 250]);
});

test('region and transformation requests on a graph', () => {
  for (const q of ['shade the region that satisfies these inequalities', 'show by shading the region R', 'draw the image of triangle A under the matrix on the grid',
    'find the region R and the maximum of 3x + 2y on the grid', 'rotate the triangle on the grid using this matrix']) {
    assert.ok(wantsGraphDrawing(q, img), q);
  }
});
