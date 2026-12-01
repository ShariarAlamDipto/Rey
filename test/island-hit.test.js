'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createIslandHitTest, cleanRect } = require('../src/main/island-hit');

function rig() {
  const log = { ignore: [], hover: [] };
  let cursor = { x: 0, y: 0 };
  const hit = createIslandHitTest({
    cursor: () => cursor, bounds: () => ({ x: 100, y: 0 }),
    setIgnore: (v) => log.ignore.push(v), onHover: (v) => log.hover.push(v),
  });
  return { hit, log, move: (x, y) => { cursor = { x, y }; hit.check(); } };
}

test('island takes the mouse only over the reported dock rim', () => {
  const { hit, log, move } = rig();
  hit.setRect({ x: 50, y: 0, width: 400, height: 12 });
  move(300, 5);
  assert.deepStrictEqual(log, { ignore: [false], hover: [true] });
  move(300, 80); // transparent space below the rim stays click-through
  assert.deepStrictEqual(log, { ignore: [false, true], hover: [true, false] });
});

test('a held press keeps the mouse after the pointer leaves the dock', () => {
  const { hit, log, move } = rig();
  hit.setRect({ x: 50, y: 0, width: 400, height: 60 });
  move(300, 20);
  hit.setHeld(true);
  move(900, 400);
  assert.deepStrictEqual(log.ignore, [false]);
  hit.setHeld(false);
  assert.deepStrictEqual(log.ignore, [false, true]);
});

test('malformed rectangles from the page are rejected', () => {
  assert.strictEqual(cleanRect(null), null);
  assert.strictEqual(cleanRect({ x: 0, y: 0, width: -1, height: 5 }), null);
  assert.strictEqual(cleanRect({ x: 0, y: 0, width: 'big', height: 5 }), null);
  assert.strictEqual(cleanRect({ x: 0, y: 0, width: 1e9, height: 5 }), null);
  assert.deepStrictEqual(cleanRect({ x: 1, y: 2, width: 3, height: 4, extra: true }), { x: 1, y: 2, width: 3, height: 4 });
  const { hit, log, move } = rig();
  hit.setRect({ x: NaN });
  move(300, 5);
  assert.deepStrictEqual(log.hover, []);
});
