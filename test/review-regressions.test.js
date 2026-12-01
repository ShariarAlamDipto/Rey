'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const os = require('node:os');
const { Store } = require('../src/main/store');
const { VoicePacks, CATALOG } = require('../src/main/voice-packs');
const { Controller } = require('../src/main/controller');
const { Driver } = require('../src/main/driver');
const { HelperClient } = require('../src/main/helper-client');
const { OnlineListener } = require('../src/main/listen-online');
const { Speech, PiperProcess } = require('../src/main/speech');
const { LazyVisual } = require('../src/main/lazy-visual');
const { effectiveSafety, POLICY } = require('../src/main/safety-policy');
const { parseOpenCommand, resolveOpenCommand } = require('../src/main/open-command');
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const tick = () => new Promise((r) => setImmediate(r));
const loadInk = () => import(pathToFileURL(path.resolve(__dirname, '../src/renderer/studio/surface-ink.js')).href);

test('cancelled driver app lookup cannot launch after Stop', async () => {
  const lookup = deferred(), abort = new AbortController();
  let launched = 0;
  const driver = new Driver({ pcAccess: { allowed: true, revision: 1 }, desktop: {}, log: () => {}, launcher: { find: () => lookup.promise, launch: async () => { launched++; return { ok: true }; } } });
  const result = driver.execute({ action: { kind: 'open_app', app: 'Fixture' } }, {}, abort.signal);
  abort.abort(); lookup.resolve({ app: { name: 'Fixture' } });
  assert.equal(await result, 'stopped');
  assert.equal(launched, 0);
});

test('a late watcher reading cannot affect or duplicate a replacement watcher', async () => {
  const readings = [], driver = new Driver({ desktop: {}, log: () => {} });
  driver.watcher = { request: () => { const d = deferred(); readings.push(d); return d.promise; } };
  driver.running = true;
  let aborted = 0;
  driver.startWatch(() => aborted++);
  driver.startWatch(() => aborted++);
  readings[0].resolve({ ok: true, escape: true }); await tick();
  assert.equal(aborted, 0);
  assert.equal(driver.watchTimer, undefined);
  assert.equal(driver.expected, null);
  driver.running = false; driver.watchSession = null;
  readings[1].resolve({ ok: false }); await tick();
});

test('stale task completion and progress cannot replace a newer question', async () => {
  const pending = deferred(), events = []; let callbacks;
  const c = new Controller({ store: { settings: {}, addHistory: () => events.push('history') },
    driver: { run: ({ ui }) => { callbacks = ui; return pending.promise; } },
    ui: { hideCard: () => events.push('hide'), island: () => events.push('island'), coverDisplay: () => events.push('cover'), overlay: () => events.push('overlay') } });
  c.pcAccess = { allowed: true };
  c.pendingTask = { goal: 'Fixture', display: {} };
  c.stopAll = () => { c.generation++; };
  const task = c.startTask();
  c.generation++; c.state = 'thinking'; events.length = 0;
  callbacks.say('old speech'); callbacks.progress({}); callbacks.mark({});
  assert.equal(await callbacks.approve({}), false);
  pending.resolve({ status: 'done', message: 'old result' }); await task;
  assert.deepEqual(events, []);
  assert.equal(c.state, 'thinking');
});

test('changing the talk key through settings IPC restarts the owning watcher', async () => {
  const vm = require('node:vm');
  const { createRequire } = require('node:module');
  const file = path.resolve(__dirname, '../src/main/main.js');
  const requireMain = createRequire(file), handlers = new Map();
  const electron = {
    app: { setName() {}, setAppUserModelId() {}, requestSingleInstanceLock: () => true, whenReady: () => ({ then() {} }) },
    ipcMain: { on() {}, handle: (name, fn) => handlers.set(name, fn) },
  };
  const context = {
    require: (name) => name === 'electron' ? electron : name === './trusted-frame' ? { isTrustedFrame: () => true } : requireMain(name),
    module: { exports: {} }, __dirname: path.dirname(file), setInterval, clearInterval,
  };
  // Defer boot and replace all native boundaries; execute the actual registered handler.
  vm.runInNewContext(fs.readFileSync(file, 'utf8') + '\nmodule.exports = { registerIpc };', context, { filename: file });
  let restarts = 0;
  const store = { settings: { talkKey: 'rctrl' }, updateSettings(patch) { this.settings = { ...this.settings, ...patch }; return { settings: this.settings, rejected: [] }; } };
  context.module.exports.registerIpc({ store, restartTalkKey: () => { restarts++; assert.equal(store.settings.talkKey, 'f8'); } });
  const result = await handlers.get('settings:set')({}, { talkKey: 'f8' });
  assert.equal(restarts, 1);
  assert.equal(result.settings.talkKey, 'f8');
});

test('failed settings persistence preserves active preferences, provenance and context', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-review-store-'));
  try {
    const store = new Store(dir);
    const before = store.settings, provenance = { ...store.settingsProvenance };
    store.contextHistory = [{ question: 'keep me' }];
    store.settingsFile = path.join(dir, 'missing-parent', 'settings.json');
    assert.throws(() => store.updateSettings({ useSessionContext: false, speak: false }));
    assert.equal(store.settings, before);
    assert.deepEqual(store.settingsProvenance, provenance);
    assert.equal(store.contextHistory.length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('voice-pack status reuses a bounded cache and explicit refresh sees installed files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-review-packs-'));
  try {
    const packs = new VoicePacks(dir), empty = packs.status();
    assert.equal(packs.status(), empty);
    fs.mkdirSync(packs.dir('whisper-base'));
    fs.writeFileSync(path.join(packs.dir('whisper-base'), CATALOG['whisper-base'].file), 'synthetic');
    const installed = packs.status({ refresh: true });
    assert.equal(installed.whisperModels.length, 1);
    assert.ok(Object.isFrozen(installed.whisperModels[0]));
    packs.cachedStatus.until = 0;
    assert.notEqual(packs.status(), installed);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('synchronous helper pipe failure settles requests and does not escape send', async () => {
  for (const method of ['request', 'send']) {
    const helper = new HelperClient('fake');
    helper.proc = { stdin: { write: () => { throw new Error('closed pipe'); } }, kill: () => { throw new Error('already gone'); } };
    helper.start = async () => {};
    const result = await helper[method]('dummy');
    assert.equal(method === 'request' ? result.ok : result, false);
    assert.equal(helper.pending.size, 0);
  }
});

test('Stop during command resolution cannot submit the old question to a provider', async () => {
  const pending = deferred();
  const c = new Controller({ store: { settings: { provider: 'claude', fastTalk: true } } });
  c.openDirect = () => pending.promise;
  c.ask = c.talkAsk = () => { throw new Error('stale question dispatched'); };
  const result = c.respond('old question', {});
  c.generation += 1;
  pending.resolve(false);
  await result;
});

test('helper request and send never cross into a replacement process after awaiting readiness', async () => {
  for (const method of ['request', 'send']) {
    const pending = deferred(), writes = [];
    const h = new HelperClient('fake');
    h.proc = { stdin: { write: (s) => writes.push(s) } };
    h.start = () => pending.promise;
    const result = method === 'request' ? h.request('dummy') : h.send({ cmd: 'dummy' });
    h.proc = { stdin: { write: (s) => writes.push(s) } };
    pending.resolve();
    const r = await result;
    assert.equal(method === 'request' ? r.ok : r, false);
    assert.deepEqual(writes, []);
  }
});

test('online startup failure is a failure, not a delayed success', async () => {
  const l = new OnlineListener();
  l.helper = { send: async () => false, kill: () => {} };
  assert.deepEqual(await l.start(), { ok: false, reason: 'helper-unavailable' });
  assert.deepEqual(await l.stop(), { ok: false, reason: 'helper-unavailable' });
  l.dispose();
});

test('old online startup completion cannot arm the new session timer', async () => {
  const sends = [];
  const l = new OnlineListener();
  l.helper = { send: () => { const d = deferred(); sends.push(d); return d.promise; }, kill: () => {} };
  const first = l.start(), second = l.start();
  assert.equal((await first).reason, 'restarted');
  sends[0].resolve(true); await tick();
  assert.equal(l.startWaiter.timer, null);
  l.dispose();
  assert.equal((await second).reason, 'cancelled');
  sends[1].resolve(false);
});

test('concurrent speech-status refreshes share a request and settle together', async () => {
  let sends = 0;
  const l = new OnlineListener();
  l.helper = { send: async () => { sends++; return true; }, kill: () => {} };
  const a = l.refresh(), b = l.refresh();
  assert.equal(a, b);
  assert.equal(sends, 1);
  l.onEvent({ event: 'status', privacy: true });
  await Promise.all([a, b]);
  l.dispose();
});

test('Piper kill and spawn failure settle queued synthesis immediately with mocked streams', async () => {
  for (const error of [false, true]) {
    const child = new EventEmitter();
    child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    let killed = 0; child.kill = () => { killed++; };
    const p = new PiperProcess({ exe: 'dummy.exe', model: 'dummy', lengthScale: 1, outDir: '.', log: () => {}, spawnProcess: () => child });
    const result = p.synth('dummy sentence');
    child.stdout.write('\n');
    assert.equal(p.queue.length, 1, 'blank output must not consume the request');
    if (error) child.emit('error', new Error('synthetic failure')); else p.kill();
    assert.equal(await result, null);
    assert.ok(killed);
    child.stdin.destroy(); child.stdout.destroy(); child.stderr.destroy();
  }
});

test('empty speech does not launch a synthesizer and Stop cancels queued Piper work', async () => {
  let stopped = 0, cancelled = 0;
  await Speech.prototype.speakUnits.call({ stop: () => stopped++, ensurePiper: () => { throw new Error('empty synthesis'); } }, [], () => {});
  assert.equal(stopped, 1);
  const fake = { speakToken: 0, player: { stop: () => {} }, piper: { queue: [{}] }, voice: { pending: new Map() }, stopPiper: () => cancelled++ };
  Speech.prototype.stop.call(fake);
  assert.equal(cancelled, 1);
});

test('lazy visual coalesces pre-load updates, preserves focus and placement, and destroys resources on close', () => {
  const created = [], sent = [], placements = [];
  const bounds = { x: 20, y: 30, width: 600, height: 500 };
  const lazy = new LazyVisual({
    create: () => {
      const w = new EventEmitter(); w.webContents = new EventEmitter(); w.dead = false;
      w.isDestroyed = () => w.dead; w.isVisible = () => false;
      w.getBounds = () => bounds;
      w.showInactive = () => {}; w.destroy = () => { w.dead = true; w.emit('closed'); };
      created.push(w); return w;
    }, place: (_w, b) => placements.push(b), send: (_w, channel, payload) => sent.push([channel, payload]),
  });
  assert.equal(created.length, 0);
  lazy.update('show', { version: 1 }); lazy.update('show', { version: 2 }); lazy.update('focus', ['part']);
  assert.equal(created.length, 1); assert.equal(sent.length, 0);
  created[0].webContents.emit('did-finish-load');
  assert.deepEqual(sent, [['visual:show', { version: 2 }], ['visual:focus', ['part']]]);
  lazy.update('hide'); assert.equal(created[0].dead, true); assert.equal(lazy.window, null);
  lazy.update('show', { version: 3 });
  assert.equal(created.length, 2);
  created[0].webContents.emit('did-finish-load'); assert.equal(sent.length, 2);
  created[1].webContents.emit('did-finish-load'); assert.equal(sent.at(-2)[1].version, 3);
  assert.deepEqual(placements, [null, bounds]);
  lazy.update('hide');
});

test('fuzzy app launch needs a tap and effective policy reports actual driving mode', async () => {
  const p = await resolveOpenCommand(parseOpenCommand('open spot'), { find: async () => ({ app: { name: 'Spotify', appId: 'dummy' }, exact: false }) });
  assert.equal(p.ask, true);
  const effective = effectiveSafety({});
  assert.equal(effective.mode, POLICY.desktopDriving ? 'supervised' : 'teach');
});

test('ink segment budgets stop both surface gaps and jumps without exceeding saved-project limits', async () => {
  const { Stroke } = await loadInk();
  const point = { x: 0, y: 0, z: 0 }, normal = { x: 0, y: 0, z: 1 };
  for (const gap of [false, true]) {
    const stroke = new Stroke({ id: 'budget', color: '#ff0000', size: 3, opacity: 1, usePressure: false, maxSegments: 1 });
    assert.equal(stroke.addSample(point, normal, 0.5), true);
    if (gap) stroke.breakSegment();
    assert.equal(stroke.addSample({ ...point, x: 0.5 }, normal, 0.5), false);
    assert.equal(stroke.sampleCount(), 1);
    assert.equal(stroke.toJSON().segments.length, 1);
  }
});

test('incremental ink matches full rebuild positions, draw indices, pressure and bounds', async () => {
  const THREE = await import('three');
  const { Stroke, buildRibbonGeometry } = await loadInk();
  const s = new Stroke({ id: 'ink', color: '#60a5fa', size: 3, opacity: 1, usePressure: true });
  const parent = new THREE.Group();
  for (let i = 0; i < 110; i++) {
    s.addSample(new THREE.Vector3(Math.sin(i * 0.013), Math.cos(i * 0.013), 0), new THREE.Vector3(0, 0, 1), (i % 10) / 10);
    s.render(parent);
    if (![0, 1, 31, 32, 63, 64, 109].includes(i)) continue;
    const reference = buildRibbonGeometry(s.segments[0], s.widthLocal, true);
    const actual = s.meshes[0].geometry;
    const count = reference.attributes.position.array.length;
    for (let j = 0; j < count; j++) assert.ok(Math.abs(reference.attributes.position.array[j] - actual.attributes.position.array[j]) < 1e-6, `point ${i}, component ${j}`);
    const expected = [...reference.index.array];
    assert.deepEqual([...actual.index.array].slice(0, actual.drawRange.count), expected);
    assert.ok(actual.attributes.position.updateRanges.length <= 1);
    for (let j = 0; j < count; j += 3) assert.ok(actual.boundingSphere.distanceToPoint(new THREE.Vector3().fromArray(actual.attributes.position.array, j)) < 1e-6);
    reference.dispose();
  }
  assert.equal(s.sampleCount(), 110);
  const geometry = s.meshes[0].geometry, material = s.meshes[0].material;
  s.render(parent);
  assert.equal(s.meshes[0].geometry, geometry); assert.equal(s.meshes[0].material, material);
  s.dispose(); assert.equal(parent.children.length, 0);
  s.render(parent); assert.equal(parent.children.length, 1); assert.equal(s.sampleCount(), 110);
  s.dispose();
});

test('ink appends reuse material and geometrically grow buffers, including gaps and restored large segments', async () => {
  const THREE = await import('three'); const { Stroke } = await loadInk();
  const s = new Stroke({ id: 'ink', color: '#60a5fa', size: 3, opacity: 1, usePressure: false });
  const parent = new THREE.Group(), geometries = new Set(), materials = new Set();
  for (let i = 0; i < 1000; i++) {
    s.addSample(new THREE.Vector3(Math.sin(i * 0.013), Math.cos(i * 0.013), 0), new THREE.Vector3(0, 0, 1), 0.5);
    s.render(parent); geometries.add(s.meshes[0].geometry); materials.add(s.meshes[0].material);
  }
  assert.ok(geometries.size <= 6); assert.equal(materials.size, 1);
  s.breakSegment(); s.addSample(new THREE.Vector3(2, 2, 0), new THREE.Vector3(0, 0, 1), 0.5); s.render(parent);
  assert.equal(s.meshes.length, 2);
  s.dispose();
  const large = new Stroke({ id: 'large', color: '#ffffff', size: 1, opacity: 1, usePressure: false,
    segments: [Array.from({ length: 33000 }, (_, i) => [i / 33000, 0, 0, 0, 0, 1, 0.5])] });
  large.render(parent);
  assert.ok(large.meshes[0].geometry.index.array instanceof Uint32Array);
  assert.equal(large.meshes[0].geometry.drawRange.count, 32999 * 6);
  large.dispose();
});
