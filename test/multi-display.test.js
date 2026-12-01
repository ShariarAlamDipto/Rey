'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { DisplaySelection } = require('../src/main/display-selection');
const { Controller } = require('../src/main/controller');
const { createRegionFollower } = require('../src/main/region-follower');

const first = { id: 1, label: 'Laptop', bounds: { x: 0, y: 0, width: 800, height: 600 }, size: { width: 800, height: 600 }, workArea: { x: 0, y: 0, width: 800, height: 560 }, scaleFactor: 1, rotation: 0 };
const second = { id: 22, label: 'External', bounds: { x: -800, y: -100, width: 800, height: 600 }, size: { width: 800, height: 600 }, workArea: { x: -800, y: -100, width: 800, height: 560 }, scaleFactor: 2, rotation: 0 };
function rig() {
  const state = { displays: [first, second], point: { x: 100, y: 100 } };
  const screen = { getAllDisplays: () => state.displays, getPrimaryDisplay: () => first,
    getCursorScreenPoint: () => state.point,
    getDisplayNearestPoint: () => state.point.x < 0 ? second : first };
  return { state, screen, selection: new DisplaySelection(screen) };
}

test('screen selection reaches a secondary display while Rey controls remain on the primary', () => {
  const { selection, state } = rig();
  assert.equal(selection.resolve().display.id, 1);
  assert.equal(selection.select('22').ok, true);
  assert.equal(selection.resolve().display.id, 22);
  assert.equal(selection.resolve().cursor, null);
  state.point = { x: -400, y: 200 };
  assert.deepEqual(selection.resolve().cursor, { x: 0.5, y: 0.5 });
});

test('pointer mode follows either display and pinned IDs survive monitor reordering', () => {
  const { selection, state } = rig();
  state.point = { x: -400, y: 200 };
  assert.equal(selection.resolve().display.id, 22);
  selection.select('22'); state.displays.reverse();
  assert.equal(selection.resolve().display.id, 22);
  assert.equal(selection.status().selected, '22');
});

test('new displays appear, invalid IDs cannot select another monitor, and unplugging resets explicitly', () => {
  const { selection, state } = rig();
  selection.select('22');
  assert.equal(selection.select('../not-a-display').ok, false);
  assert.equal(selection.status().selected, '22');
  state.displays = [...state.displays, { ...second, id: 33, label: 'Third' }];
  assert.equal(selection.status().displays.length, 3);
  state.displays = [first];
  assert.equal(selection.resolve(), null);
  assert.equal(selection.reconcile(), true);
  assert.equal(selection.status().selected, 'pointer');
  assert.equal(selection.resolve().display.id, 1);
});

function controllerFixture() {
  const { selection } = rig(), events = [];
  const c = new Controller({ displays: selection, driver: { running: false }, speech: { stop() {} },
    ui: { island() {}, overlay: (...args) => events.push(args), overlayInteractive: (on) => events.push(['interactive', on]),
      coverDisplay: (display) => events.push(['display', display.id]), hideAsk() {}, captureChanged() {} } });
  return { c, events };
}

test('choosing a screen invalidates cached images and starts the clip overlay on that screen', () => {
  const { c, events } = controllerFixture();
  c.session = { image: 'old screenshot' }; c.lastShot = c.session;
  assert.equal(c.selectDisplay('22').ok, true);
  assert.equal(c.session, null); assert.equal(c.lastShot, null);
  c.startRegionSelect();
  assert.equal(c.regionDisplay.id, 22);
  assert.ok(events.some(([name, id]) => name === 'display' && id === 22));
  assert.ok(events.some(([name, on]) => name === 'interactive' && on));
  c.stopAll({ quiet: true });
  assert.equal(c.regionDisplay, null);
  assert.ok(events.some(([name]) => name === 'region:stop'));
  assert.deepEqual(events.filter(([name]) => name === 'interactive').at(-1), ['interactive', false]);
});

test('pointer-mode clipping follows monitor crossings before dragging, independently of the buddy', () => {
  let current = first, pointer = first;
  const moved = [];
  const follower = createRegionFollower({ mode: () => 'pointer', current: () => current,
    underPointer: () => pointer, move: (display) => { current = display; moved.push(display.id); } });
  try {
    follower.start(); pointer = second; follower.tick();
    assert.equal(current.id, 22);
    follower.setDragging(true); pointer = first; follower.tick();
    assert.equal(current.id, 22, 'active rectangle stays bound to its starting screen');
    follower.setDragging(false); follower.tick();
    assert.equal(current.id, 1);
    follower.stop(); pointer = second; follower.tick();
    assert.equal(current.id, 1, 'no movement after cancellation');
    assert.deepEqual(moved, [22, 1]);
  } finally { follower.stop(); }
});

test('an explicitly pinned monitor never follows the pointer back to another screen', () => {
  const follower = createRegionFollower({ mode: () => '22', current: () => second, underPointer: () => first,
    move: () => { throw new Error('must remain on pinned screen'); } });
  try { follower.start(); follower.tick(); } finally { follower.stop(); }
});

test('controller locks the drag display and captures the second monitor after a pre-drag crossing', async () => {
  const { c } = controllerFixture();
  let captured;
  c.ui.card = () => {};
  c.newSession = async (_purpose, input) => { captured = input; return { image: 'fixture' }; };
  c.startRegionSelect(); c.moveRegionTo(second); c.setRegionDragging(true);
  c.moveRegionTo(first);
  assert.equal(c.regionDisplay.id, 22);
  await c.onRegionDone({ x1: 20, y1: 30, x2: 220, y2: 130 });
  assert.equal(captured.display.id, 22);
  assert.deepEqual(captured.region, { x: 20, y: 30, width: 200, height: 100 });
  assert.equal(c.regionDisplay, null);
});

function loadCapture(state, screen, sources) {
  const file = path.resolve(__dirname, '../src/main/capture.js'), requireCapture = createRequire(file);
  const crops = [], requests = [], grabs = [];
  const image = (width = 1600, height = 1200) => ({ getSize: () => ({ width, height }), isEmpty: () => false,
    toBitmap: () => Buffer.alloc(width * height * 4, 80),
    crop(rect) { crops.push(rect); return image(rect.width, rect.height); },
    resize: ({ width: w, height: h }) => image(w, h), toJPEG: () => Buffer.from('jpeg fixture') });
  const electron = { screen, nativeImage: { createFromBuffer: () => image(8, 8) }, desktopCapturer: { getSources: async (options) => {
    requests.push(options); return sources(options, image);
  } } };
  const context = { require: (name) => name === 'electron' ? electron : requireCapture(name),
    module: { exports: {} }, Buffer, setTimeout, clearTimeout };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  const capture = context.module.exports;
  const grabber = { isDestroyed: () => false, webContents: { executeJavaScript: async (code) => {
    grabs.push(JSON.parse(code.slice('grabScreen('.length, -1)));
    return 'data:image/jpeg;base64,' + Buffer.from('jpeg fixture').toString('base64');
  } } };
  return { capture, image, crops, requests, grabs, grabber };
}

test('fast capture matches display IDs rather than source ordering and respects mixed DPI', async () => {
  const { state, screen } = rig();
  const f = loadCapture(state, screen, () => [
    { display_id: '22', id: 'screen:external' }, { display_id: '1', id: 'screen:laptop' },
  ]);
  await f.capture.refreshScreenIds(); f.capture.useGrabber(f.grabber);
  const result = await f.capture.captureDisplay(second);
  assert.equal(result.ok, true); assert.equal(f.grabs[0].sourceId, 'screen:external');
  assert.equal(f.grabs[0].maxWidth, 1600); assert.equal(f.grabs[0].maxHeight, 1200);
  assert.equal(f.requests.length, 1, 'one cached source enumeration, no enumeration on capture');
});

test('region cropping uses display-local DIPs on negative-origin, scaled monitors', async () => {
  const { state, screen } = rig();
  const f = loadCapture(state, screen, (_options, image) => [{ display_id: '22', thumbnail: image() }]);
  const result = await f.capture.captureDisplay(second, { x: 50, y: 25, width: 100, height: 80 });
  assert.equal(result.ok, true);
  assert.deepEqual(f.crops, [{ x: 100, y: 50, width: 200, height: 160 }]);
});

test('one remaining source cannot substitute for a missing second-screen source', async () => {
  const { state, screen } = rig();
  const f = loadCapture(state, screen, (_options, image) => [{ display_id: '1', thumbnail: image() }]);
  assert.equal((await f.capture.captureDisplay(second)).ok, false);
  state.displays = [first];
  const count = f.requests.length;
  assert.equal((await f.capture.captureDisplay(second)).ok, false);
  assert.equal(f.requests.length, count, 'disconnected screen is rejected before capture');
});

test('a display removed or rescaled during an awaited frame never returns another screen image', async () => {
  const { state, screen } = rig(); let finish;
  const f = loadCapture(state, screen, () => new Promise((resolve) => { finish = resolve; }));
  const pending = f.capture.captureDisplay(second);
  await new Promise((resolve) => setImmediate(resolve));
  state.displays = [first];
  finish([{ display_id: '22', thumbnail: f.image() }]);
  const result = await pending;
  assert.equal(result.ok, false); assert.match(result.error, /layout changed/);
});

test('out-of-order source refreshes cannot overwrite the latest display mapping', async () => {
  const { state, screen } = rig(); const finishes = [];
  const f = loadCapture(state, screen, () => new Promise((resolve) => finishes.push(resolve)));
  const old = f.capture.refreshScreenIds(), latest = f.capture.refreshScreenIds();
  finishes[1]([{ display_id: '22', id: 'screen:new' }]); await latest;
  finishes[0]([{ display_id: '22', id: 'screen:old' }]); await old;
  f.capture.useGrabber(f.grabber);
  assert.equal((await f.capture.captureDisplay(second)).ok, true);
  assert.equal(f.grabs[0].sourceId, 'screen:new');
});
