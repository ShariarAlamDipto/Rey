'use strict';
// "Solve … and write it on the screen": the checked maths solver writes the working line by
// line, wrong lines in red, and a follow-up writes the last solution without a new model call.
const test = require('node:test');
const assert = require('node:assert/strict');

const raw = (steps, write_at = { x: 0.5, y: 0.25 }) => ({
  is_math: true, readable: true, board: 'General', topic: 'linear equations', question: 'Solve $2x + 3 = 11$',
  parts: [{ label: '', answer: '$x = 4$', say_answer: 'x equals 4', steps,
    checks: [{ kind: 'equals', what: 'x = 4 satisfies 2x + 3 = 11', lhs: '2x + 3', rhs: '11', vars: [{ name: 'x', value: '4' }], answer: '', places: 0, rounding: 'none', variable: '', angles: 'rad' }] }],
  diagram: { show: false, x_min: 0, x_max: 1, y_min: 0, y_max: 1, angles: 'rad', items: [], caption: '' },
  tips: [], beats: ['Subtract three, then divide by two.'], assumptions: [], unreadable: [], write_at,
});
const step = (working, reason, calc, marks = '') => ({ working, reason, calc, marks });
const GOOD = [step('$2x + 3 = 11$', 'Start from the equation', '2x + 3 = 11'), step('$2x = 8$', 'Subtract 3 from both sides', '2x = 8', 'M1'), step('$x = 4$', 'Divide both sides by 2', 'x = 4', 'A1')];

async function withController(replies, run) {
  const adapterPath = require.resolve('../src/main/providers/claude');
  const controllerPath = require.resolve('../src/main/controller');
  const adapter = require(adapterPath); const original = adapter.askClaude;
  let calls = 0;
  adapter.askClaude = async () => ({ ok: true, raw: replies[Math.min(calls++, replies.length - 1)], meta: {} });
  // Fresh copies of everything that captured the provider functions (controller, flows, index).
  const src = require('node:path').resolve(__dirname, '../src/main');
  for (const id of Object.keys(require.cache)) if (id.startsWith(src) && id !== adapterPath) delete require.cache[id];
  let c;
  try {
    const { Controller } = require(controllerPath);
    const events = [];
    c = new Controller({
      store: { settings: { provider: 'claude', fastTalk: false, speak: true, useSessionContext: true }, contextHistory: [], addHistory() {} },
      ui: { island() {}, card: (_v, data) => events.push({ ch: 'card', data }), overlay: (ch, data) => events.push({ ch, data }), coverDisplay() {}, hideCard() {} },
      speech: { speakBeats: async (beats, show, caption) => beats.forEach((b, i) => { show(i); caption(b.say); }), stop() {} },
      driver: { running: false }, log() {}, workDir: __dirname,
    });
    c.session = { id: 'fixture', purpose: 'ask', display: { bounds: { x: 0, y: 0, width: 1600, height: 900 } }, image: null, region: null };
    await run(c, events, () => calls);
  } finally {
    if (c?.clearTimer) clearTimeout(c.clearTimer);
    adapter.askClaude = original;
  }
}
const written = (events) => events.filter((e) => e.ch === 'draw').flatMap((e) => e.data.items);

test('maths to write on the screen is solved, checked and written one line per step', () => withController([raw(GOOD)], async (c, events, calls) => {
  await c.respond('Solve 2x + 3 = 11 and write the working on the screen', { spoken: false });
  assert.equal(calls(), 1);
  const items = written(events);
  assert.equal(items.length, 4, 'three lines of working and the answer');
  assert.ok(items.every((i) => i.kind === 'write' && i.strokes.length > 0));
  assert.ok(items.every((i, k) => k === 0 || i.y > items[k - 1].y), 'each line under the one before');
  assert.equal(items[0].x, 800); // write_at x = 0.5 of a 1600 px display
  assert.ok(events.filter((e) => e.ch === 'card').every((e) => e.data.update === true), 'the answer box does not drop down');
  assert.equal(c.state, 'idle');
}));

test('a wrong line is caught, repaired once, and written correctly', () => withController([
  raw([GOOD[0], step('$2x = 7$', 'Subtract 3', '2x = 7', 'M1'), GOOD[2]]), raw(GOOD),
], async (c, events, calls) => {
  await c.respond('Solve 2x + 3 = 11 and write the working on the screen', { spoken: false });
  assert.equal(calls(), 2, 'the wrong line triggered one repair');
  assert.ok(written(events).every((i) => !i.color || i.color !== '#ef4444'));
}));

test('a wrong line that survives the repair is written in red with a cross', () => withController([
  raw([GOOD[0], step('$2x = 7$', 'Subtract 3', '2x = 7', 'M1'), GOOD[2]]),
], async (c, events) => {
  await c.respond('Solve 2x + 3 = 11 and write the working on the screen', { spoken: false });
  const red = written(events).filter((i) => i.color === '#ef4444');
  assert.equal(red.length, 1);
}));

test('"write those steps on the screen" after a solution writes it without asking the model again', () => withController([raw(GOOD)], async (c, events, calls) => {
  await c.respond('Solve 2x + 3 = 11', { spoken: false });
  assert.equal(written(events).length, 0, 'not asked to write: card only');
  assert.ok(events.some((e) => e.ch === 'card' && e.data.reply && !e.data.update));
  await c.respond('Write down all those steps on the screen', { spoken: false });
  assert.equal(calls(), 1, 'no second model call');
  assert.equal(written(events).length, 4);
}));
