'use strict';
// Regressions for the 2026-11-03 review: each test failed against the code before its fix.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');

// The talk path streams from Claude; replace only that module before the controller loads it.
const streamPath = require.resolve('../src/main/providers/claude-stream');
let streamReply = '';
require.cache[streamPath] = { id: streamPath, filename: streamPath, loaded: true, exports: {
  streamClaude: async ({ onText }) => { onText(streamReply); return { ok: true, text: streamReply, meta: {} }; },
  buildStreamArgs: () => [],
} };
const { Controller } = require('../src/main/controller');
const { Speech } = require('../src/main/speech');
const { sanitizeFigure } = require('../src/main/figure-schema');
const { evaluate } = require('../src/main/math/evaluate');

const importRenderer = (file) => import(pathToFileURL(path.resolve(__dirname, '../src/renderer/common', file)).href);
const tick = () => new Promise((r) => setImmediate(r));

/** main.js run in a sandbox with Electron stubbed; returns its IPC handlers and chosen internals. */
function loadMain(globals = {}) {
  const file = path.resolve(__dirname, '../src/main/main.js');
  const requireMain = createRequire(file), handlers = new Map(), listeners = new Map();
  const electron = {
    app: { setName() {}, setAppUserModelId() {}, requestSingleInstanceLock: () => true, whenReady: () => ({ then() {} }) },
    ipcMain: { on: (n, fn) => listeners.set(n, fn), handle: (n, fn) => handlers.set(n, fn) },
  };
  const context = {
    require: (n) => n === 'electron' ? electron : n === './trusted-frame' ? { isTrustedFrame: () => true } : requireMain(n),
    module: { exports: {} }, __dirname: path.dirname(file), setInterval, clearInterval, ...globals,
  };
  vm.runInNewContext(fs.readFileSync(file, 'utf8') + '\nmodule.exports = { registerIpc, createPlayer, w };', context, { filename: file });
  return { ...context.module.exports, handlers, listeners };
}

test('changing the listening engine retries online listening instead of throwing', async () => {
  const { registerIpc, handlers } = loadMain();
  let retried = 0;
  const store = { settings: { listenEngine: 'auto' }, updateSettings(patch) { this.settings = { ...this.settings, ...patch }; return { settings: this.settings, rejected: [] }; } };
  registerIpc({ store, retryOnlineListening: () => retried++ });
  const result = await handlers.get('settings:set')({}, { listenEngine: 'whisper' });
  assert.equal(retried, 1);
  assert.equal(result.settings.listenEngine, 'whisper');
});

test('a finished or stopped sentence leaves no playback watchdog behind', async () => {
  const timers = new Set();
  const { createPlayer, w, listeners } = loadMain({
    setTimeout: (fn) => { const h = { fn }; timers.add(h); return h; },
    clearTimeout: (h) => timers.delete(h),
  });
  const sender = { isDestroyed: () => false, send() {} };
  w.island = { isDestroyed: () => false, webContents: sender };
  let id = 0;
  const player = createPlayer();
  const sent = [];
  sender.send = (ch, payload) => sent.push(payload);
  const first = player.play(Buffer.alloc(4)); id = sent[0].id;
  listeners.get('tts:ended')({ sender }, id); await first;
  assert.equal(timers.size, 0, 'acknowledged sentence must clear its timer');
  const second = player.play(Buffer.alloc(4));
  player.stop(); await second;
  assert.equal(timers.size, 0, 'Stop must clear pending timers');
  const third = player.play(Buffer.alloc(4));
  [...timers][0].fn(); await third; // watchdog fires when no acknowledgement ever comes
  assert.equal(timers.size, 0);
});

test('Stop while Rey is speaking prevents the follow-up drawing pass', async () => {
  streamReply = 'Here is the cube. [DRAW]';
  let finishSpeech;
  const ui = new Proxy({}, { get: () => () => {} });
  const c = new Controller({ store: { settings: { speak: true }, contextHistory: [], addHistory() {} }, ui, log() {},
    driver: { running: false, stop() {} },
    speech: { stop() {}, speakStream: () => ({ push() {}, end() {}, done: new Promise((r) => { finishSpeech = r; }) }) } });
  let drew = 0;
  c.drawPass = async () => { drew++; };
  c.session = { image: null, display: {} };
  const answer = c.talkAsk('draw a cube', { spoken: true });
  await tick();
  c.stopAll();
  finishSpeech();
  await answer;
  assert.equal(drew, 0);
});

test('an unstopped [DRAW] reply still runs the drawing pass', async () => {
  streamReply = 'Here is the cube. [DRAW]';
  const ui = new Proxy({}, { get: () => () => {} });
  const c = new Controller({ store: { settings: { speak: true }, contextHistory: [], addHistory() {} }, ui, log() {},
    driver: { running: false, stop() {} },
    speech: { stop() {}, speakStream: () => ({ push() {}, end() {}, done: Promise.resolve() }) } });
  let drew = 0;
  c.drawPass = async () => { drew++; };
  c.session = { image: null, display: {} };
  await c.talkAsk('draw a cube', { spoken: true });
  assert.equal(drew, 1);
});

function fakeSpeech(listenEngine) {
  const calls = [];
  const s = Object.create(Speech.prototype);
  Object.assign(s, {
    tempDir: os.tmpdir(), log() {},
    packs: { status: () => ({ whisperCli: 'whisper.exe', whisperModels: [{ id: 'whisper-base', file: 'm' }] }) },
    getSettings: () => ({ whisperModel: 'base', language: 'en', listenEngine }),
    transcribeWhisper: async () => { calls.push('whisper'); return { ok: true, text: 'hi', engine: 'whisper' }; },
    ears: { request: async () => { calls.push('windows'); return { ok: true, text: 'hi' }; } },
  });
  return { s, calls };
}

test('basic listening uses Windows recognition, not Whisper, and says so', async () => {
  const basic = fakeSpeech('basic');
  assert.deepEqual(await basic.s.transcribe(Buffer.alloc(44)), { ok: true, text: 'hi', engine: 'windows' });
  assert.deepEqual(basic.calls, ['windows']);
  const whisper = fakeSpeech('whisper');
  await whisper.s.transcribe(Buffer.alloc(44));
  assert.deepEqual(whisper.calls, ['whisper']);
});

test('English-only listening uses the selected model instead of the first installed model', async () => {
  const { s } = fakeSpeech('whisper');
  s.packs = { status: () => ({ whisperCli: 'whisper.exe', whisperModels: [
    { id: 'whisper-turbo', file: 'slow.bin' }, { id: 'whisper-base.en', file: 'english.bin' },
  ] }) };
  s.getSettings = () => ({ whisperModel: 'base.en', language: 'en', listenEngine: 'whisper' });
  s.transcribeWhisper = async (_cli, model, _wav, language) => {
    assert.equal(model, 'english.bin');
    assert.equal(language, 'en');
    return { ok: true, text: 'Hello', engine: 'whisper' };
  };
  assert.equal((await s.transcribe(Buffer.alloc(44))).text, 'Hello');
});

test('the transcript reports the engine that actually produced it', async () => {
  const c = new Controller({ store: { settings: {} }, ui: {}, log() {} });
  c.speech = { transcribe: async () => ({ ok: true, text: 'hi', engine: 'windows' }) };
  const r = await c.recognise({ engine: 'local', local: Promise.resolve({ wav: new Uint8Array(4) }) });
  assert.equal(r.via, 'windows');
});

test('only spin and pulse keep the render loop running', async () => {
  const { isAnimated } = await importRenderer('animation.mjs');
  assert.equal(isAnimated({ userData: { partId: 'AB' } }), false); // figure parts have no animate
  assert.equal(isAnimated({ userData: { animate: 'none' } }), false);
  assert.equal(isAnimated({ userData: { animate: 'spin' } }), true);
  assert.equal(isAnimated({ userData: { animate: 'pulse' } }), true);
});

test('dashed edges stay bounded however short the other edges are', async () => {
  const { dashLayout } = await importRenderer('figure-scale.mjs');
  assert.deepEqual(dashLayout(0, 0.1), { count: 0, dash: 0 });
  assert.equal(dashLayout(3, 0).count, 40);
  assert.equal(dashLayout(3, 3e-6).count, 40); // was 416 666 rods
  assert.equal(dashLayout(3, 0.075).count, 20); // ordinary figures keep their look
  assert.equal(dashLayout(0.05, 0.075).count, 1);
});

test('an edge between two points at the same position is rejected', () => {
  const fig = { is_figure: true, title: 't', unit: 'm',
    points: [{ id: 'A', x: 0, y: 0, z: 0 }, { id: 'B', x: 0, y: 0, z: 0 }, { id: 'C', x: 4, y: 0, z: 0 }],
    edges: [{ id: 'AB', from: 'A', to: 'B', style: 'dashed', label: '' }, { id: 'AC', from: 'A', to: 'C', style: 'solid', label: '' }],
    faces: [], angles: [], norths: [], ground: [], vertical: [], given: [], answers: [], explanation: [], solution: [], notes: [] };
  assert.match(sanitizeFigure(fig).error, /edge AB has no length/);
});

/** Exact P(X <= k) for X ~ B(n, 1/2), from BigInt binomial coefficients. */
function exactHalfCdf(n, k) {
  let c = 1n, s = 0n;
  for (let i = 0; i <= k; i++) { s += c; c = (c * BigInt(n - i)) / BigInt(i + 1); }
  const scale = 10n ** 30n;
  return Number((s * scale) / (2n ** BigInt(n))) / 1e30;
}

test('binomial probabilities stay finite and exact for large n', () => {
  const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
  for (const [n, k] of [[20, 10], [1000, 480], [1100, 550], [2000, 1050], [10000, 5000]]) near(evaluate(`binomcdf(${n}, 0.5, ${k})`), exactHalfCdf(n, k), 1e-10);
  near(evaluate('binompdf(10000, 0.5, 5000)'), exactHalfCdf(10000, 5000) - exactHalfCdf(10000, 4999), 1e-12);
  // P(X <= k) for p equals P(Y >= n-k) for 1-p.
  near(evaluate('binomcdf(300, 0.3, 80)') + evaluate('binomcdf(300, 0.7, 219)'), 1, 1e-12);
  assert.equal(evaluate('binomcdf(10, 0.3, -1)'), 0);
  assert.equal(evaluate('binomcdf(10, 0.3, 10)'), 1);
  assert.equal(evaluate('binomcdf(10, 0.3, 1/0)'), 1);
  assert.equal(evaluate('binomcdf(10, 0, 0)'), 1);
  assert.equal(evaluate('binompdf(10, 1, 10)'), 1);
  assert.ok(Number.isNaN(evaluate('binomcdf(10, 1.5, 3)')));
  const started = Date.now();
  for (let i = 0; i < 20; i++) evaluate('binomcdf(10000, 0.5, 5000)');
  assert.ok(Date.now() - started < 200, 'binomcdf must be linear in k');
});

test('a Whisper that cannot start falls back to Windows recognition', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-whisper-'));
  try {
    const { s, calls } = fakeSpeech('whisper');
    delete s.transcribeWhisper; // use the real one, pointed at a program that does not exist
    s.packs = { status: () => ({ whisperCli: path.join(dir, 'whisper-cli.exe'), whisperModels: [{ id: 'whisper-base', file: 'm' }] }) };
    assert.deepEqual(await s.transcribe(Buffer.alloc(44)), { ok: true, text: 'hi', engine: 'windows' });
    assert.deepEqual(calls, ['windows']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('startup sweeps leftover Codex run folders (they hold screenshots) and nothing else', async () => {
  const { sweepCodexRuns } = require('../src/main/providers/codex');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-work-'));
  try {
    const left = fs.mkdtempSync(path.join(dir, 'codex-'));
    fs.writeFileSync(path.join(left, 'screen.jpg'), 'pixels');
    fs.mkdirSync(path.join(dir, 'codex-notes')); // not a run folder name
    fs.writeFileSync(path.join(dir, 'keep.txt'), 'user data');
    assert.equal(await sweepCodexRuns(dir), 1);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['codex-notes', 'keep.txt']);
    assert.equal(await sweepCodexRuns(path.join(dir, 'missing')), 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a settings file that cannot be written is reported, not thrown', async () => {
  const { registerIpc, handlers } = loadMain();
  const store = { settings: { speak: true }, updateSettings() { throw new Error('EPERM: operation not permitted'); } };
  registerIpc({ store, log() {} });
  const res = await handlers.get('settings:set')({}, { speak: false });
  assert.match(res.error, /Could not save settings/);
  assert.equal(res.settings.speak, true);
});
