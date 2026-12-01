'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCloseHitTest, cleanTargets } = require('../src/main/overlay-hit');

function rig() {
  const calls = [];
  const state = { cursor: { x: 0, y: 0 }, bounds: { x: 100, y: 50 } };
  const hit = createCloseHitTest({ cursor: () => state.cursor, bounds: () => state.bounds, setIgnore: (v) => calls.push(v), intervalMs: 5 });
  return { hit, calls, state };
}

test('the overlay takes clicks only while the pointer is on a close button', () => {
  const { hit, calls, state } = rig();
  hit.setTargets([{ x: 200, y: 100, r: 11 }]);
  assert.deepEqual(calls, []); // pointer elsewhere: stays click-through, nothing to change
  state.cursor = { x: 305, y: 152 }; // overlay at 100,50 -> local 205,102: on the button
  hit.check();
  assert.deepEqual(calls, [false]);
  hit.check(); // no repeat calls while it stays there
  state.cursor = { x: 400, y: 400 };
  hit.check();
  assert.deepEqual(calls, [false, true]);
  hit.stop();
});

test('closing the last writing restores click-through at once', () => {
  const { hit, calls, state } = rig();
  hit.setTargets([{ x: 200, y: 100, r: 11 }]);
  state.cursor = { x: 300, y: 150 };
  hit.check();
  hit.setTargets([]); // the ✕ under the pointer was clicked and removed
  assert.deepEqual(calls, [false, true]);
  hit.stop();
});

test('region selection owns the mouse: no decisions while locked', () => {
  const { hit, calls, state } = rig();
  hit.setTargets([{ x: 200, y: 100, r: 11 }]);
  hit.setLocked(true);
  state.cursor = { x: 300, y: 150 };
  hit.check();
  assert.deepEqual(calls, []);
  hit.setLocked(false);
  hit.check();
  assert.deepEqual(calls, [false]);
  hit.stop();
});

test('targets from the page are validated', () => {
  assert.deepEqual(cleanTargets('nope'), []);
  assert.deepEqual(cleanTargets([{ x: 1, y: 2, r: 11 }, { x: NaN, y: 2, r: 3 }, { x: 1, y: 2, r: 999 }, null, { x: '1', y: 2, r: 3 }]), [{ x: 1, y: 2, r: 11 }]);
  assert.equal(cleanTargets(Array.from({ length: 100 }, () => ({ x: 1, y: 1, r: 5 }))).length, 32);
});

test('the watcher runs only while there is a close button', async () => {
  const { hit, calls, state } = rig();
  hit.setTargets([{ x: 200, y: 100, r: 11 }]);
  state.cursor = { x: 300, y: 150 };
  await new Promise((r) => setTimeout(r, 30)); // the timer notices without a manual check
  assert.deepEqual(calls, [false]);
  hit.setTargets([]);
  state.cursor = { x: 300, y: 150 };
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(calls, [false, true]);
  hit.stop();
});
