'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = () => import(pathToFileURL(path.resolve(__dirname, '../src/renderer/studio/history.js')).href);
const op = (cost, log = []) => ({ cost, apply: () => log.push(`apply ${cost}`), revert: () => log.push(`revert ${cost}`) });

test('undo history forgets the oldest ops when it holds too much ink', async () => {
  const { History } = await load();
  const h = new History(() => {}, { maxCost: 1000 });
  for (let i = 0; i < 5; i++) h.push(op(300));
  assert.ok(h.cost <= 1000, `cost ${h.cost}`);
  assert.equal(h.done.length, 3);
});

test('a single huge op stays undoable', async () => {
  const { History } = await load();
  const h = new History(() => {}, { maxCost: 1000 });
  h.push(op(10)); h.push(op(5000));
  assert.equal(h.done.length, 1);
  assert.equal(h.undo(), true);
  assert.equal(h.redo(), true);
});

test('the op limit still applies and undo/redo order is unchanged', async () => {
  const { History } = await load();
  const log = [];
  const h = new History(() => {}, { maxOps: 3 });
  for (let i = 1; i <= 5; i++) h.push(op(i, log));
  assert.deepEqual(h.done.map((o) => o.cost), [3, 4, 5]);
  h.undo(); h.undo(); h.redo();
  assert.deepEqual(log, ['revert 5', 'revert 4', 'apply 4']);
  h.push(op(9));
  assert.equal(h.canRedo, false);
});
