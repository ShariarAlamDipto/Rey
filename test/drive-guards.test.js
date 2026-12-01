'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { outcomeText, isRepeating, regionDiff, targetChanged } = require('../src/main/drive-guards');

test('a timed-out action is "unknown outcome", never a plain failure or success', () => {
  assert.equal(outcomeText({ ok: true }, 'click failed'), 'ok');
  assert.equal(outcomeText({ ok: false, reason: 'timeout', unknownOutcome: true }, 'click failed'), 'unknown outcome');
  assert.equal(outcomeText({ ok: false }, 'click failed'), 'click failed');
});

test('the third identical action in a row is caught; progress elsewhere resets it', () => {
  const click = { kind: 'click', target: 'Save', x: 0.5, y: 0.5 };
  const steps = [{ action: { ...click } }, { action: { ...click, x: 0.505 } }];
  assert.equal(isRepeating(steps.slice(0, 1), click), false);
  assert.equal(isRepeating(steps, click), true);
  assert.equal(isRepeating(steps, { ...click, x: 0.8 }), false); // a different place
  assert.equal(isRepeating([...steps, { action: { kind: 'type', text: 'hi', target: 'Name' } }], click), false);
  const type = { kind: 'type', text: 'hello', target: 'Notes' };
  assert.equal(isRepeating([{ action: type }, { action: type }], type), true);
  assert.equal(isRepeating([{ action: type }, { action: type }], { ...type, text: 'other' }), false);
});

test('target-change check compares only the area around the target', () => {
  const W = 40; const H = 40;
  const before = new Uint8Array(W * H * 4).fill(200);
  const after = Uint8Array.from(before);
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) after.set([20, 20, 20, 255], (y * W + x) * 4); // far corner changes
  assert.equal(targetChanged(regionDiff(before, after, W, H, 30, 30, 6)), false); // target elsewhere: unchanged
  assert.equal(targetChanged(regionDiff(before, after, W, H, 5, 5, 6)), true);   // target in the changed corner
  assert.equal(regionDiff(before, before, W, H, 20, 20, 50), 0);
});
