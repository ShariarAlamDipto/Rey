'use strict';
// A question the maths solver turns down ("not a maths problem") is answered the way any other
// question is: on the fast streamed path when Claude and fast talk are selected. It used to go
// to the slower structured path whatever the settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Controller } = require('../src/main/controller');

function controller(settings) {
  const ui = new Proxy({}, { get: () => () => {} });
  const c = new Controller({ store: { settings, contextHistory: [], addHistory() {} }, ui, log() {}, driver: { running: false, stop() {} }, speech: { stop() {} } });
  const calls = [];
  c.talkAsk = async (q) => { calls.push(['talk', q]); };
  c.ask = async (q) => { calls.push(['ask', q]); };
  c.session = { image: Buffer.alloc(1), imageSize: { width: 1000, height: 800 }, display: {} };
  return { c, calls };
}

test('an ordinary question takes the streamed path with Claude and fast talk', async () => {
  const { c, calls } = controller({ provider: 'claude', fastTalk: true });
  await c.answer('why is 18 in r3', { spoken: true });
  assert.deepEqual(calls, [['talk', 'why is 18 in r3']]);
});

test('diagrams, Codex and fast talk switched off keep the structured path', async () => {
  const drawing = controller({ provider: 'claude', fastTalk: true });
  await drawing.c.answer('draw a diagram of the heart', { spoken: true });
  const codex = controller({ provider: 'codex', fastTalk: true });
  await codex.c.answer('why is 18 in r3', { spoken: true });
  const slow = controller({ provider: 'claude', fastTalk: false });
  await slow.c.answer('why is 18 in r3', { spoken: true });
  assert.deepEqual([drawing.calls[0][0], codex.calls[0][0], slow.calls[0][0]], ['ask', 'ask', 'ask']);
});

test('an open visual keeps follow-ups on the structured path unless Rey is asked to write', async () => {
  const { c, calls } = controller({ provider: 'claude', fastTalk: true });
  c.visualOpen = true;
  await c.answer('what is this part', { spoken: true });
  await c.answer('write the steps on the screen', { spoken: true }, { writing: true });
  assert.deepEqual(calls.map((x) => x[0]), ['ask', 'talk']);
});
