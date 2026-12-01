'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PcAccess } = require('../src/main/pc-access');
const { Controller } = require('../src/main/controller');
const { Driver } = require('../src/main/driver');

function fixture() {
  const events = [];
  const pcAccess = new PcAccess();
  const c = new Controller({ pcAccess, store: { settings: {} },
    driver: { running: false, stop: () => events.push('driver stopped') },
    desktop: { kill: () => events.push('helper killed') },
    speech: { stop: () => events.push('speech stopped') },
    ui: { island() {}, card: () => events.push('home'), hideAsk() {},
      overlay() {}, buddy() {}, accessChanged: () => events.push('access changed') } });
  c.stopShortcut = 'Ctrl+Alt+Q';
  return { c, pcAccess, events };
}

test('one explicit session grant starts pending and subsequent tasks without asking again', () => {
  const { c, pcAccess, events } = fixture();
  let starts = 0;
  c.startTask = () => { starts++; c.pendingTask = null; };
  c.pendingTask = { goal: 'first task' };
  c.offerTask({});
  assert.equal(starts, 0);
  assert.deepEqual(events, ['home']);
  assert.equal(c.grantPcAccess().ok, true);
  assert.equal(starts, 1);
  c.pendingTask = { goal: 'second task' }; c.offerTask({});
  assert.equal(starts, 2);
  assert.equal(pcAccess.allowed, true);
  assert.equal(new PcAccess().allowed, false);
});

test('grant requires a registered emergency shortcut', () => {
  const { c, pcAccess } = fixture();
  c.stopShortcut = null;
  assert.equal(c.grantPcAccess().ok, false);
  assert.equal(pcAccess.allowed, false);
});

test('revoke cancels inference, running input, pending tasks and speech before another task can start', () => {
  const { c, pcAccess, events } = fixture();
  pcAccess.grant();
  const abort = new AbortController(); c.abort = abort;
  c.driver.running = true; c.pendingTask = { goal: 'pending' };
  c.revokePcAccess();
  assert.equal(pcAccess.allowed, false);
  assert.equal(abort.signal.aborted, true);
  assert.equal(c.pendingTask, null);
  for (const event of ['helper killed', 'driver stopped', 'speech stopped', 'access changed']) assert.ok(events.includes(event));
});

test('driver refuses all dispatch with access off, and dispatches consequential input under the grant', async () => {
  const pcAccess = new PcAccess(); let requests = 0;
  const driver = new Driver({ pcAccess, log() {}, desktop: { request: async () => { requests++; return { ok: true }; } } });
  const step = { action: { kind: 'type', text: 'fixture', risky: true } };
  assert.equal(await driver.execute(step, {}), 'PC access is off');
  assert.equal((await driver.run({})).status, 'need_user');
  assert.equal(requests, 0);
  pcAccess.grant(); await driver.execute(step, {});
  assert.equal(requests, 1);
  pcAccess.revoke(); await driver.execute(step, {});
  assert.equal(requests, 1);
});

test('revoke and regrant during app lookup cannot revive old work', async () => {
  const pcAccess = new PcAccess(); pcAccess.grant();
  let finish, launches = 0;
  const driver = new Driver({ pcAccess, log() {}, desktop: {}, launcher: {
    find: () => new Promise((resolve) => { finish = resolve; }),
    launch: () => { launches++; },
  } });
  const old = driver.execute({ action: { kind: 'open_app', app: 'fixture' } }, {});
  pcAccess.revoke(); pcAccess.grant(); finish({ app: { name: 'fixture' } });
  assert.equal(await old, 'PC access is off');
  assert.equal(launches, 0);
});

test('driver stop interrupts an active native request as well as model inference', () => {
  let aborted = false, killed = false;
  const driver = new Driver({ log() {}, desktop: { kill: () => { killed = true; } } });
  driver.running = true; driver.abort = () => { aborted = true; };
  driver.stop();
  assert.equal(aborted, true); assert.equal(killed, true);
});

test('production emergency shortcut invokes revoke, including its fallback registration', () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const { createRequire } = require('node:module');
  const file = path.resolve(__dirname, '../src/main/main.js');
  const requireMain = createRequire(file), registered = new Map();
  const electron = {
    app: { setName() {}, setAppUserModelId() {}, requestSingleInstanceLock: () => true, whenReady: () => ({ then() {} }) },
    globalShortcut: { register(accel, fn) {
      if (accel === 'Control+Alt+Q') return false;
      registered.set(accel, fn); return true;
    } },
  };
  const context = { require: (name) => name === 'electron' ? electron : requireMain(name),
    module: { exports: {} }, __dirname: path.dirname(file), setInterval, clearInterval };
  vm.runInNewContext(fs.readFileSync(file, 'utf8') + '\nmodule.exports = { registerHotkeys };', context, { filename: file });
  let revokes = 0;
  const result = context.module.exports.registerHotkeys({ revokePcAccess: () => revokes++ }, { settings: {} });
  assert.equal(result.active.stop, 'Control+Alt+Shift+Q');
  registered.get(result.active.stop)();
  assert.equal(revokes, 1);
});
