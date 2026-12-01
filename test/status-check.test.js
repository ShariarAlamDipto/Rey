'use strict';
// The idle status check: a good sign-in is remembered (no CLI start every two minutes), a
// problem never is, and one slow network reply is retried before Rey says it is offline.
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkStatus, forgetSignIn, SIGN_IN_TTL_MS } = require('../src/main/status');

const ctx = { provider: 'claude', settings: { claudePath: '' }, hotkeys: { active: { voice: 'Control+Alt+R' } }, engines: { listen: 'whisper', speak: 'piper' } };
const noWait = async () => {};

test('a good sign-in is read once, then again only after ten minutes', async () => {
  forgetSignIn();
  let reads = 0;
  let clock = 1000;
  const deps = { probe: async () => true, signIn: async () => { reads += 1; return { ok: true, detail: 'Claude pro' }; }, now: () => clock, wait: noWait };
  for (let i = 0; i < 4; i++) { assert.equal((await checkStatus(ctx, deps)).level, 'ready'); clock += 2 * 60 * 1000; }
  assert.equal(reads, 1);
  clock += SIGN_IN_TTL_MS;
  await checkStatus(ctx, deps);
  assert.equal(reads, 2);
});

test('a sign-in problem is never remembered, and asking to check now forgets a good one', async () => {
  forgetSignIn();
  let reads = 0;
  let ok = false;
  const deps = { probe: async () => true, signIn: async () => { reads += 1; return ok ? { ok: true, detail: 'Claude pro' } : { ok: false, reason: 'Claude Code is signed out' }; }, now: () => 5000, wait: noWait };
  assert.equal((await checkStatus(ctx, deps)).level, 'offline');
  ok = true;
  assert.equal((await checkStatus(ctx, deps)).level, 'ready'); // re-read at once: the problem cleared
  assert.equal(reads, 2);
  await checkStatus(ctx, deps);
  assert.equal(reads, 2);
  forgetSignIn();
  await checkStatus(ctx, deps);
  assert.equal(reads, 3);
});

test('another provider or CLI path is a different sign-in', async () => {
  forgetSignIn();
  let reads = 0;
  const deps = { probe: async () => true, signIn: async () => { reads += 1; return { ok: true, detail: 'Claude pro' }; }, now: () => 1, wait: noWait };
  await checkStatus(ctx, deps);
  await checkStatus({ ...ctx, settings: { claudePath: 'C:\\other\\claude.exe' } }, deps);
  assert.equal(reads, 2);
});

test('one failed network probe is retried before reporting offline', async () => {
  forgetSignIn();
  const answers = [false, true];
  let waited = 0;
  const deps = { probe: async () => answers.shift(), signIn: async () => ({ ok: true, detail: 'Claude pro' }), now: () => 1, wait: async (ms) => { waited += ms; } };
  assert.equal((await checkStatus(ctx, deps)).level, 'ready');
  assert.ok(waited > 0);
  const down = { ...deps, probe: async () => false };
  assert.equal((await checkStatus(ctx, down)).level, 'offline');
});
