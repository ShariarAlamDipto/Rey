'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTalkReply } = require('../src/main/talk-prompt');
const { pixelsToUnit } = require('../src/main/providers');
const { readUsage, usageText } = require('../src/main/providers/usage');
const { Controller } = require('../src/main/controller');

const SIZE = { width: 1000, height: 500 };

test('talk mark tags become normalised marks, kept out of speech, in speaking order', () => {
  const r = parseTalkReply('this is the error. [UNDERLINE:400,312,520] it says consol, [CIRCLE:322,312,70,22:typo] so fix it. [ARROW:10,20:here]', SIZE);
  assert.equal(r.spoken, 'this is the error. it says consol, so fix it.');
  assert.deepEqual(r.marks.map((m) => m.kind), ['underline', 'circle', 'arrow']);
  const circle = r.marks[1];
  assert.deepEqual([circle.x, circle.y, circle.w, circle.h, circle.label], [0.322, 0.624, 0.07, 0.044, 'typo']);
  assert.equal(r.marks[0].h, 0); // underline has no height
  assert.ok(r.marks[0].at < r.marks[1].at && r.marks[1].at <= r.marks[2].at);
});

test('talk marks: no screenshot, junk and half-written tags draw nothing', () => {
  assert.equal(parseTalkReply('[CIRCLE:1,2,3,4:x] hi', null).marks.length, 0);
  assert.equal(parseTalkReply('[CIRCLE:abc] hi', SIZE).marks.length, 0);
  const partial = parseTalkReply('look here [HIGHLIGHT:10,2', SIZE);
  assert.equal(partial.marks.length, 0);
  assert.equal(partial.spoken, 'look here');
  const many = parseTalkReply(Array.from({ length: 9 }, (_, i) => `[BOX:${i},1,2,2]`).join(' '), SIZE);
  assert.equal(many.marks.length, 6);
  assert.equal(parseTalkReply('[CIRCLE:5000,-40,10,10]', SIZE).marks[0].x, 1); // clamped on screen
});

test('drive steps arrive in screenshot pixels and are converted to the 0..1 contract', () => {
  const raw = { status: 'continue', speech: '', action: { kind: 'click', x: 683, y: 384, x2: 0, y2: 0 } };
  const out = pixelsToUnit(raw, { width: 1366, height: 768 });
  assert.deepEqual([out.action.x, out.action.y], [0.5, 0.5]);
  assert.equal(raw.action.x, 683); // input not mutated
  assert.equal(pixelsToUnit(JSON.stringify(raw), { width: 1366, height: 768 }).action.x, 0.5);
  assert.equal(pixelsToUnit(raw, null), raw);
});

test('token usage is read from the CLI result and printed compactly', () => {
  const u = readUsage({ usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 700, output_tokens: 42 }, total_cost_usd: 0.01 });
  assert.deepEqual(u, { inTokens: 15, cachedTokens: 700, outTokens: 42, costUsd: 0.01 });
  assert.equal(usageText(u), 'in=15 cached=700 out=42');
  assert.equal(readUsage(null).inTokens, 0);
});

test('conversation context keeps every turn and written working across arbitrary pauses', () => {
  const now = Date.parse('2026-11-01T12:00:00Z');
  const at = (minAgo) => new Date(now - minAgo * 60000).toISOString();
  const store = { settings: {}, contextHistory: [
    { question: 'old topic', answer: 'a', at: at(120) },
    { question: 'q0', answer: 'z', at: at(70) },
    { question: 'q1', answer: 'x'.repeat(900), wrote: 'ADD R1, R1, #5', at: at(45) }, // a 13-minute pause after this…
    { question: 'q2', answer: 'b', at: at(32) },                                         // …still the same session
    { question: 'q3', answer: 'c', at: at(20) },
    { question: 'q4', answer: 'd', at: at(10) },
    { question: 'q5', answer: 'e', at: at(5) },
    { question: 'q6', answer: 'f', at: at(1) },
  ] };
  const c = new Controller({ store });
  const h = c.historyForModel(now);
  assert.deepEqual(h.map((t) => t.question), ['old topic', 'q0', 'q1', 'q2', 'q3', 'q4', 'q5', 'q6']);
  assert.equal(h[2].answer, `${'x'.repeat(900)}\nWritten on screen: ADD R1, R1, #5`);
  assert.equal(c.historyForModel(now + 24 * 60 * 60000).length, 8);
  store.settings.useSessionContext = false;
  assert.equal(c.historyForModel(now).length, 0);
});

test('a screen follow-up without a screenshot borrows the last one (and says how old it is)', () => {
  const c = new Controller({ store: { settings: {}, contextHistory: [] } });
  const shot = { id: 's1', image: Buffer.from('jpeg'), imageSize: { width: 1366, height: 768 }, display: { id: 1 }, region: null, at: Date.now() - 3 * 60000 };
  c.session = shot;
  c.screenContext('what is this?');
  assert.equal(c.lastShot, shot); // remembered
  c.session = { id: 'v1', image: null, display: { id: 1 }, region: null, at: Date.now() };
  c.screenContext('so what does single precision mean on the screen?');
  assert.equal(c.session.image, shot.image);
  assert.ok(c.session.shotAgeMs >= 3 * 60000 - 1000);
  c.session = { id: 'v2', image: null, at: Date.now() };
  c.screenContext('how much is 8 bits?'); // not about the screen: nothing borrowed
  assert.equal(c.session.image, null);
  c.session = { id: 'v3', image: null, at: Date.now() };
  c.screenContext('Can you write it for me?'); // writing needs the screen to place it
  assert.equal(c.session.image, shot.image);
  c.lastShot = { ...shot, at: Date.now() - 11 * 60000 };
  c.session = { id: 'v4', image: null, at: Date.now() };
  c.screenContext('what is this?'); // too old to trust
  assert.equal(c.session.image, null);
  const { buildTalkPrompt } = require('../src/main/talk-prompt');
  assert.match(buildTalkPrompt({ question: 'q', imageSize: { width: 1366, height: 768 }, shotAgeMs: 180000 }), /about 3 minutes ago/);
  assert.match(buildTalkPrompt({ question: 'q' }), /holding right ctrl/);
});

test('Allow pop-up: one answer resolves the step; Stop and timeouts never act', async () => {
  const asked = [];
  const ui = { ask: (p) => asked.push(p), hideAsk() {}, hideCard() {}, card() {}, island() {} };
  const c = new Controller({ store: { settings: {} }, ui });
  const pending = c.askApproval({ goal: 'g', action: { kind: 'click', target: 'Save' }, speech: '' }, null);
  assert.equal(asked[0].kind, 'approval');
  assert.match(asked[0].title, /click Save/);
  c.answerAsk(true);
  assert.equal(await pending, true);
  const second = c.askApproval({ goal: 'g', action: { kind: 'type' }, speech: '' }, null);
  c.answerAsk(false);
  assert.equal(await second, false);
  // A new question replaces an unanswered one, which counts as "no".
  const stale = c.askApproval({ goal: 'g', action: { kind: 'click' }, speech: '' }, null);
  const fresh = c.askApproval({ goal: 'g', action: { kind: 'click' }, speech: '' }, null);
  assert.equal(await stale, false);
  c.answerAsk(true);
  assert.equal(await fresh, true);
});

test('task glow is switched on for the run and off afterwards, even when it fails', async () => {
  const overlay = [];
  const ui = { overlay: (ch, p) => overlay.push([ch, p]), coverDisplay() {}, hideAsk() {}, hideCard() {}, card() {}, island() {}, buddy() {} };
  const c = new Controller({
    store: { settings: { provider: 'claude', speak: false }, addHistory() {} }, ui, log() {},
    speech: { stop() {}, speak() {} },
    driver: { running: false, stop() {}, run: async () => ({ status: 'failed', message: 'nope' }) },
  });
  c.pcAccess = { allowed: true };
  c.pendingTask = { goal: 'open notepad', display: { id: 1, bounds: { x: 0, y: 0, width: 10, height: 10 } } };
  await c.startTask();
  const glows = overlay.filter(([ch]) => ch === 'glow').map(([, on]) => on);
  assert.deepEqual(glows, [true, false]);
});
