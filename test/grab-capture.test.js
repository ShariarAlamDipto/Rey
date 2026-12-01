'use strict';
// The hidden grab page must stop the screen stream on every path, including a frame that
// never arrives and a stream granted after main has already given up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.resolve(__dirname, '../src/renderer/grab/grab.js'), 'utf8');
const REQ = { sourceId: 's', maxWidth: 10, maxHeight: 10, crop: { x: 0, y: 0, width: 1, height: 1 }, outWidth: 4, outHeight: 4, quality: 0.8, timeoutMs: 50 };

function page({ grantAfterMs = 0, frame = true }) {
  const track = { stopped: 0, stop() { this.stopped++; } };
  const stream = { getTracks: () => [track] };
  const window = {};
  const document = { createElement: (tag) => (tag === 'video'
    ? { play: async () => {}, requestVideoFrameCallback: (cb) => { if (frame) cb(); }, videoWidth: 10, videoHeight: 10 }
    : { getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,AA==' }) };
  const navigator = { mediaDevices: { getUserMedia: () => new Promise((r) => setTimeout(() => r(stream), grantAfterMs)) } };
  vm.runInNewContext(SRC, { window, document, navigator, setTimeout, clearTimeout });
  return { grab: window.grabScreen, track };
}

test('a normal grab returns a JPEG and stops the stream', async () => {
  const { grab, track } = page({});
  assert.match(await grab(REQ), /^data:image\/jpeg/);
  assert.equal(track.stopped, 1);
});

test('a frame that never arrives times out and stops the stream', async () => {
  const { grab, track } = page({ frame: false });
  await assert.rejects(grab(REQ), /timed out/);
  assert.equal(track.stopped, 1);
});

test('a stream granted after the deadline is stopped at once', async () => {
  const { grab, track } = page({ grantAfterMs: 120 });
  await assert.rejects(grab(REQ), /timed out/);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(track.stopped, 1);
});
