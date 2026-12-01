'use strict';
// Warm Whisper: one long-lived whisper-server keeps the model loaded (~0.5 s per utterance saved).
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { WhisperServer, serverArgs, cleanWhisperText } = require('../src/main/whisper-server');

function fakeProc() {
  const p = new EventEmitter();
  p.stdout = new EventEmitter(); p.stderr = new EventEmitter();
  p.killed = false; p.kill = () => { p.killed = true; p.emit('exit', null); };
  return p;
}

function harness({ readyAfter = 1, reply = ' Hello there.\n', fail = false } = {}) {
  const spawned = [];
  const posts = [];
  let pings = 0;
  const server = new WhisperServer({
    exe: 'C:/w/whisper-server.exe', model: 'C:/w/base.bin', threads: '4', language: 'en', log() {},
    pickPort: async () => 40123,
    spawnProcess: (exe, args, opts) => { const p = fakeProc(); spawned.push({ exe, args, opts, p }); return p; },
    fetchImpl: async (url, init = {}) => {
      if (!init.method || init.method === 'GET') { pings += 1; if (pings < readyAfter) throw new Error('ECONNREFUSED'); return { ok: true, text: async () => '' }; }
      posts.push({ url, init });
      if (fail) return { ok: false, status: 500, text: async () => 'boom' };
      return { ok: true, text: async () => reply };
    },
    readyPollMs: 1,
  });
  return { server, spawned, posts };
}

test('server args load the model once and listen on loopback only', () => {
  const args = serverArgs({ model: 'm.bin', threads: '4', language: '', port: 5000 });
  assert.deepEqual(args.slice(0, 2), ['-m', 'm.bin']);
  assert.equal(args[args.indexOf('--host') + 1], '127.0.0.1');
  assert.equal(args[args.indexOf('--port') + 1], '5000');
  assert.equal(args[args.indexOf('-l') + 1], 'en');
  for (const flag of ['-mc', '-sns', '-nth', '-nt']) assert.ok(args.includes(flag), flag);
});

test('transcribe starts the server once, waits for it, and posts the WAV', async () => {
  const { server, spawned, posts } = harness({ readyAfter: 3 });
  const a = await server.transcribe(Buffer.from('RIFF....'));
  const b = await server.transcribe(Buffer.from('RIFF....'));
  assert.deepEqual(a, { ok: true, text: 'Hello there.', engine: 'whisper' });
  assert.equal(b.ok, true);
  assert.equal(spawned.length, 1, 'model loaded once');
  assert.equal(posts.length, 2);
  assert.equal(posts[0].url, 'http://127.0.0.1:40123/inference');
  assert.equal(spawned[0].opts.windowsHide, true);
  assert.equal(spawned[0].opts.shell, false);
});

test('a failed request reports an error so the caller can fall back to whisper-cli', async () => {
  const { server } = harness({ fail: true });
  const r = await server.transcribe(Buffer.from('x'));
  assert.equal(r.ok, false);
  assert.match(r.error, /500/);
});

test('a server that exits is started again on the next request', async () => {
  const { server, spawned } = harness();
  await server.transcribe(Buffer.from('x'));
  spawned[0].p.emit('exit', 1);
  await server.transcribe(Buffer.from('x'));
  assert.equal(spawned.length, 2);
});

test('kill stops the process', async () => {
  const { server, spawned } = harness();
  await server.start();
  server.kill();
  assert.equal(spawned[0].p.killed, true);
  assert.equal(server.dead, true);
});

test('Whisper text cleanup drops bracketed tags and noise markers', () => {
  assert.equal(cleanWhisperText(' [BLANK_AUDIO] (music) Solve   for x.\n'), 'Solve for x.');
});

test('a server that fails to start is not retried for a while, so utterances go straight to whisper-cli (review)', async () => {
  let now = 0; const spawned = [];
  const server = new WhisperServer({
    exe: 'C:/w/whisper-server.exe', model: 'm', threads: '4', language: 'en', log() {},
    pickPort: async () => 1, readyPollMs: 1, readyTimeoutMs: 5, now: () => now,
    spawnProcess: () => { const p = fakeProc(); spawned.push(p); return p; },
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
  });
  const first = await server.transcribe(Buffer.from('x'));
  assert.equal(first.ok, false);
  assert.equal(server.available, false);
  const again = await server.transcribe(Buffer.from('x'));
  assert.equal(again.ok, false);
  assert.equal(spawned.length, 1, 'no second 15 s wait');
  now += 10 * 60 * 1000;
  assert.equal(server.available, true, 'retried after the cool-down');
});
