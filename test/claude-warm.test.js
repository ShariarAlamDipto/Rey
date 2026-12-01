'use strict';
// A Claude Code process started while the user is still talking answers ~1 s sooner
// (median 0.86 s vs 1.85 s to the first word, measured 2026-11-05).
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createWarmPool } = require('../src/main/providers/claude-warm');

function fakeChild() {
  const c = new EventEmitter();
  c.stdin = new EventEmitter(); c.stdin.end = () => {};
  c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
  c.exitCode = null; c.killed = false;
  c.kill = () => { c.killed = true; c.exitCode = 1; c.emit('exit', 1); };
  return c;
}

function pool(opts = {}) {
  const spawned = [];
  let now = 0;
  const p = createWarmPool({
    spawnProcess: (cmd, args, o) => { const c = fakeChild(); spawned.push({ cmd, args, o, c }); return c; },
    now: () => now, ttlMs: 1000, setTimer: () => 0, clearTimer: () => {}, ...opts,
  });
  return { p, spawned, advance: (ms) => { now += ms; } };
}

const spec = { command: 'claude', cwd: 'C:/work', model: 'haiku', systemPrompt: 'talk', webSearch: false };

test('a prewarmed process is handed over once for the same call shape', () => {
  const { p, spawned } = pool();
  p.prewarm(spec);
  assert.equal(spawned.length, 1);
  assert.ok(spawned[0].args.includes('--model') && spawned[0].args.includes('haiku'));
  assert.equal(spawned[0].o.shell, false);
  assert.equal(spawned[0].o.windowsHide, true);
  assert.equal(p.take(spec), spawned[0].c);
  assert.equal(p.take(spec), null, 'never handed out twice');
});

test('a different model, prompt or tool set never reuses the warm process', () => {
  const { p, spawned } = pool();
  p.prewarm(spec);
  assert.equal(p.take({ ...spec, model: 'sonnet' }), null);
  assert.equal(p.take({ ...spec, webSearch: true }), null);
  assert.equal(p.take({ ...spec, systemPrompt: 'other' }), null);
  assert.equal(p.take(spec), spawned[0].c, 'still there for a matching call');
});

test('prewarming twice keeps one process; a new shape replaces the old one', () => {
  const { p, spawned } = pool();
  p.prewarm(spec);
  p.prewarm(spec);
  assert.equal(spawned.length, 1);
  p.prewarm({ ...spec, model: 'sonnet' });
  assert.equal(spawned.length, 2);
  assert.equal(spawned[0].c.killed, true);
});

test('an expired or exited process is not used', () => {
  const { p, spawned, advance } = pool();
  p.prewarm(spec);
  advance(1500);
  assert.equal(p.take(spec), null);
  assert.equal(spawned[0].c.killed, true);
  p.prewarm(spec);
  spawned[1].c.exitCode = 0; spawned[1].c.emit('exit', 0);
  assert.equal(p.take(spec), null);
});

test('a spawn error is swallowed and the call spawns fresh', () => {
  const { p } = pool({ spawnProcess: () => { throw new Error('ENOENT'); } });
  assert.doesNotThrow(() => p.prewarm(spec));
  assert.equal(p.take(spec), null);
});

test('dispose kills the spare process', () => {
  const { p, spawned } = pool();
  p.prewarm(spec);
  p.dispose();
  assert.equal(spawned[0].c.killed, true);
  assert.equal(p.take(spec), null);
});

test('controller: the talk key prewarms the quick-model call, never for Codex or with streaming off', () => {
  const { Controller } = require('../src/main/controller');
  const seen = [];
  const fakePool = { prewarm: (s) => seen.push(s), take: () => null };
  const make = (settings) => new Controller({ store: { settings }, ui: { island() {} }, log() {}, workDir: 'C:/work', claudeWarm: fakePool });
  make({ provider: 'claude', talkModel: 'sonnet', quickModel: 'haiku' }).armTalk();
  make({ provider: 'codex' }).armTalk();
  make({ provider: 'claude', fastTalk: false }).armTalk();
  assert.equal(seen.length, 1);
  assert.equal(seen[0].model, 'haiku');
  assert.equal(seen[0].webSearch, false);
  assert.equal(seen[0].cwd, 'C:/work');
});

test('controller: a writing question asks the pool for the stronger model (so a quick spare is not used)', () => {
  const { Controller } = require('../src/main/controller');
  const c = new Controller({ store: { settings: { provider: 'claude', talkModel: 'sonnet', quickModel: 'haiku' } }, ui: {}, log() {}, workDir: 'C:/work' });
  assert.equal(c.talkSpec({ writing: true }).model, 'sonnet');
  assert.equal(c.talkSpec().model, 'haiku');
  assert.notEqual(JSON.stringify(c.talkSpec({ search: true })), JSON.stringify(c.talkSpec()));
});
