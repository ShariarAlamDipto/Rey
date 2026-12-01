'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { JsonFileWriter, writeTextAtomicSync } = require('../src/main/json-writer');

function temp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-writer-'));
  return Promise.resolve(fn(dir)).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}
const tmpFiles = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));

test('rapid saves coalesce and the newest snapshot wins', () => temp(async (dir) => {
  const file = path.join(dir, 'c.json'); let saved = 0;
  const w = new JsonFileWriter(file, { onSaved: () => saved++ });
  for (let i = 0; i < 50; i++) w.write(JSON.stringify({ i }));
  await w.idle();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { i: 49 });
  assert.ok(saved < 50, `coalesced (${saved} writes)`);
  assert.deepEqual(tmpFiles(dir), []);
}));

test('a synchronous commit is never overwritten by an older queued write', () => temp(async (dir) => {
  const file = path.join(dir, 'c.json');
  const w = new JsonFileWriter(file);
  w.write('"old conversation"'); // in flight
  w.write('"old, newer turn"');  // queued
  w.cancel(); writeTextAtomicSync(file, '"new conversation"'); // switching sessions
  await w.idle();
  assert.equal(fs.readFileSync(file, 'utf8'), '"new conversation"');
  assert.deepEqual(tmpFiles(dir), []);
}));

test('quit flushes a save that has not landed yet', () => temp(async (dir) => {
  const file = path.join(dir, 'c.json');
  const w = new JsonFileWriter(file);
  w.write('"last turn"');
  w.flushSync();
  assert.equal(fs.readFileSync(file, 'utf8'), '"last turn"');
  await w.idle();
  assert.equal(fs.readFileSync(file, 'utf8'), '"last turn"');
}));

test('a failed save is reported, not thrown', () => temp(async (dir) => {
  const errors = [];
  const w = new JsonFileWriter(path.join(dir, 'missing', 'c.json'), { onError: (e) => errors.push(e.code) });
  w.write('{}');
  await w.idle();
  assert.deepEqual(errors, ['ENOENT']);
}));
