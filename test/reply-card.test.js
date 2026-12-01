'use strict';
// The reply card drops down for spoken answers, but not for answers Rey writes on the screen:
// those only refresh a card that is already open.
const test = require('node:test');
const assert = require('node:assert/strict');

const streamPath = require.resolve('../src/main/providers/claude-stream');
let streamReply = '';
require.cache[streamPath] = { id: streamPath, filename: streamPath, loaded: true, exports: {
  streamClaude: async ({ onText }) => { onText(streamReply); return { ok: true, text: streamReply, meta: {} }; },
  buildStreamArgs: () => [],
} };
const { Controller } = require('../src/main/controller');

function talk(reply, question) {
  streamReply = reply;
  const cards = [];
  const ui = new Proxy({ card: (view, data) => cards.push({ view, data }) }, { get: (t, k) => t[k] || (() => {}) });
  const c = new Controller({ store: { settings: { speak: false }, contextHistory: [], addHistory() {} }, ui, log() {},
    driver: { running: false, stop() {} }, speech: { stop() {} } });
  c.drawMarks = () => {}; // the overlay itself is covered by handwriting.test.js
  c.session = { image: Buffer.alloc(1), imageSize: { width: 1000, height: 800 }, display: {} };
  return c.talkAsk(question, { spoken: true }).then(() => { clearTimeout(c.clearTimer); return cards; });
}

test('an answer written on the screen does not drop the card down', async () => {
  const cards = await talk('First step. [WRITE:100,100:x = 2] Done.', 'write the working on screen');
  assert.ok(cards.length >= 2);
  assert.ok(cards.every((c) => c.data.update === true), 'pending and final cards only update an open card');
  assert.match(cards.at(-1).data.reply.details, /x = 2/); // still available if the card is opened
});

test('a spoken answer still shows the card', async () => {
  const cards = await talk('It is the derivative.', 'what is this?');
  assert.ok(cards.filter((c) => !c.data.partial).every((c) => !c.data.update));
});

test('the words so far reach the open card while the answer streams, without tags', async () => {
  const cards = await talk('The save button is up top. [CIRCLE:52,38,60,24:save] Click it.', 'where is save?');
  const partial = cards.find((c) => typeof c.data.partial === 'string');
  assert.ok(partial, 'a partial card was sent');
  assert.equal(partial.data.update, true); // never reopens a card the user closed
  assert.equal(partial.data.pending, true);
  assert.ok(!partial.data.partial.includes('['));
  assert.equal(cards.at(-1).data.reply.speech, 'The save button is up top. Click it.');
  assert.equal(cards.at(-1).data.partial, undefined);
});

test('asked to write but nothing was written: the card shows the answer', async () => {
  const cards = await talk('I can explain it instead.', 'write the working on screen');
  assert.equal(cards[0].data.update, true);
  assert.equal(cards.at(-1).data.update, undefined);
});

test('errors always show the card', async () => {
  const c = new Controller({ store: { settings: {} }, ui: {}, log() {} });
  const cards = [];
  c.ui = { card: (v, d) => cards.push(d) };
  c.showReply({ error: 'x' }, false);
  assert.equal(cards[0].update, undefined);
});
