'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { refineAxes, grayFromBGRA } = require('../src/main/graph/graph-refine');

/** White paper with light minor gridlines every 10 px and darker major ones every 50 px. */
function gridImage({ width = 600, height = 400, dark = false } = {}) {
  const data = new Uint8Array(width * height).fill(dark ? 30 : 255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const major = x % 50 === 0 || y % 50 === 0;
      const minor = x % 10 === 0 || y % 10 === 0;
      if (major) data[y * width + x] = dark ? 200 : 90;
      else if (minor) data[y * width + x] = dark ? 90 : 200;
    }
  }
  return { width, height, data };
}
const AXES = (o = {}) => ({ x1: { value: 0, px: 100 }, x2: { value: 8, px: 500 }, y1: { value: 0, px: 350 }, y2: { value: 6, px: 50 },
  plot: { left: 50, top: 50, right: 550, bottom: 350 }, ...o });

test('readings a few pixels off snap to the major gridline', () => {
  const r = refineAxes(AXES({ x1: { value: 0, px: 104 }, x2: { value: 8, px: 497 }, y1: { value: 0, px: 346 }, y2: { value: 6, px: 53 } }), gridImage());
  // A 1-px line at pixel index 100 is centred at position 100.5.
  assert.deepStrictEqual([r.axes.x1.px, r.axes.x2.px, r.axes.y1.px, r.axes.y2.px], [100.5, 500.5, 350.5, 50.5]);
  assert.strictEqual(r.moved.length, 4);
});

test('exact readings are left alone', () => {
  assert.strictEqual(refineAxes(AXES(), gridImage()).moved.length, 0);
});

test('works on a dark page with light lines', () => {
  const r = refineAxes(AXES({ x1: { value: 0, px: 96 } }), gridImage({ dark: true }));
  assert.strictEqual(r.axes.x1.px, 100.5);
});

test('no gridlines nearby: the reading is kept', () => {
  const blank = { width: 600, height: 400, data: new Uint8Array(600 * 400).fill(255) };
  const r = refineAxes(AXES({ x1: { value: 0, px: 104 } }), blank);
  assert.strictEqual(r.axes.x1.px, 104);
  assert.strictEqual(r.moved.length, 0);
});

test('a line spread over two pixels is found at its sub-pixel centre', () => {
  const width = 300; const height = 200;
  const data = new Uint8Array(width * height).fill(255);
  for (let y = 0; y < height; y++) { data[y * width + 119] = 140; data[y * width + 120] = 140; } // centred at 120.0
  const axes = { x1: { value: 0, px: 116 }, x2: { value: 1, px: 250 }, y1: { value: 0, px: 150 }, y2: { value: 1, px: 50 }, plot: { left: 20, top: 20, right: 280, bottom: 180 } };
  assert.strictEqual(refineAxes(axes, { width, height, data }).axes.x1.px, 120);
});

test('BGRA to gray', () => {
  const g = grayFromBGRA(Buffer.from([0, 0, 255, 255, 255, 255, 255, 255]), 2, 1);
  assert.deepStrictEqual([...g.data], [76, 255]);
});
