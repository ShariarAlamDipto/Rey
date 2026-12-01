'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { islandLeft, savedCentre, SNAP_PX } = require('../src/main/island-place');

const AREA = { x: 0, y: 0, width: 1536, height: 816 };

test('a centre at the middle of the screen gives a centred island', () => {
  assert.strictEqual(islandLeft(768, 560, AREA), 488);
});

test('a centre close to the middle snaps to it', () => {
  assert.strictEqual(islandLeft(768 + SNAP_PX, 560, AREA), 488);
  assert.strictEqual(islandLeft(768 - SNAP_PX, 560, AREA), 488);
});

test('a centre farther from the middle stays where it was put', () => {
  assert.strictEqual(islandLeft(768 + SNAP_PX + 1, 560, AREA), 488 + SNAP_PX + 1);
});

test('the island never leaves the work area', () => {
  assert.strictEqual(islandLeft(-500, 560, AREA), 0);
  assert.strictEqual(islandLeft(5000, 560, AREA), 1536 - 560);
});

test('works on a display that does not start at 0', () => {
  const right = { x: 1536, y: 0, width: 1920, height: 1040 };
  assert.strictEqual(islandLeft(1536 + 960, 560, right), 1536 + 680);
});

test('a saved centre is kept, an old left-edge position is dropped', () => {
  assert.strictEqual(savedCentre({ cx: 900, y: 0 }), 900);
  assert.strictEqual(savedCentre({ x: 610, y: 0 }), null); // left edge of an older, narrower island
  assert.strictEqual(savedCentre(null), null);
  assert.strictEqual(savedCentre({ cx: NaN, y: 0 }), null);
});
