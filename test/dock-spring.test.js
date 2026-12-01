'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { BASE, PEAK, REACH, targetSize, stepSpring, settled } = require('../src/renderer/island/dock-spring.js');

test('dock icons peak under the pointer and fall back to base size at the reach edge', () => {
  assert.strictEqual(targetSize(0), PEAK);
  assert.strictEqual(targetSize(REACH), BASE);
  assert.strictEqual(targetSize(-REACH * 2), BASE);
  assert.strictEqual(targetSize(Infinity), BASE);
  const half = targetSize(REACH / 2);
  assert.ok(half > BASE && half < PEAK);
  assert.strictEqual(targetSize(-40), targetSize(40));
});

test('dock spring settles on its target without blowing up', () => {
  let s = { size: BASE, velocity: 0 };
  for (let i = 0; i < 120; i++) s = stepSpring(s, PEAK, 1 / 60); // two seconds of frames
  assert.ok(settled(s, PEAK), JSON.stringify(s));
});

test('dock spring returns a new state and ignores huge frame gaps', () => {
  const start = { size: BASE, velocity: 0 };
  const next = stepSpring(start, PEAK, 5); // a stalled frame is capped, not simulated for 5 s
  assert.notStrictEqual(next, start);
  assert.deepStrictEqual(start, { size: BASE, velocity: 0 });
  assert.ok(Number.isFinite(next.size) && next.size > BASE);
});
