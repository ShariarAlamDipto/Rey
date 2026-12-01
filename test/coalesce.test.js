'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { coalesce } = require('../src/main/coalesce');
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

test('overlapping calls run once more at most, and the last run sees the newest state', async () => {
  const gates = []; const seen = []; let state = 'old';
  const run = coalesce(async () => { const g = deferred(); gates.push(g); const at = state; await g.promise; seen.push(at); });
  const a = run(); state = 'new'; const b = run(); const c = run();
  assert.equal(a, b); assert.equal(b, c);
  gates[0].resolve(); await new Promise((r) => setImmediate(r));
  assert.equal(gates.length, 2, 'exactly one follow-up run');
  gates[1].resolve(); await a;
  assert.deepEqual(seen, ['old', 'new']);
});

test('a failing run is reported and the next call runs normally', async () => {
  const errors = []; let n = 0;
  const run = coalesce(async () => { if (n++ === 0) throw new Error('offline'); }, (e) => errors.push(e.message));
  await run(); await run();
  assert.deepEqual(errors, ['offline']);
  assert.equal(n, 2);
});
