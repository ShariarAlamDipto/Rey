'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeAnnotation, sanitizeReply, REPLY_JSON_SCHEMA, LIMITS } = require('../src/main/reply-schema');
const { SYSTEM_PROMPT, buildUserPrompt } = require('../src/main/prompt');

const write = (text, fields = {}) => ({ kind: 'write', text, x: null, y: null, w: 0, h: 0, label: '', points: [], color: 'blue', ...fields });
const rawReply = (observation = { status: 'notNeeded', entities: [], relations: [], unknowns: [] }) => ({
  beats: [
    { say: 'Subtract three from both sides.', marks: [write('2x = 14', { x: 0.5, y: 0.2 })], focus: [] },
    { say: 'Divide by two.', marks: [write('x = 7')], focus: [] },
  ], details: '', task: '', visual: { kind: 'none', title: '', objects: [] }, observation,
});

// Real orchestration/controller, mocked CLI boundary. No provider, desktop, microphone or network.
async function withController(provider, transport, run) {
  const adapterPath = require.resolve(`../src/main/providers/${provider}`);
  const indexPath = require.resolve('../src/main/providers');
  const controllerPath = require.resolve('../src/main/controller');
  const adapter = require(adapterPath), method = provider === 'codex' ? 'askCodex' : 'askClaude';
  const original = adapter[method];
  const cached = [indexPath, controllerPath].map((p) => require.cache[p]);
  adapter[method] = transport;
  delete require.cache[indexPath]; delete require.cache[controllerPath];
  let c;
  try {
    const { Controller } = require(controllerPath);
    const events = [], history = [];
    c = new Controller({
      store: { settings: { provider, fastTalk: false, speak: true, useSessionContext: true }, contextHistory: [], addHistory: (h) => history.push(h) },
      ui: { island: (ch, data) => events.push({ ch, data }), card: (_view, data) => events.push({ ch: 'card', data }),
        overlay: (ch, data) => events.push({ ch, data }), coverDisplay() {}, hideCard() {} },
      speech: { speakBeats: async (beats, show, caption) => beats.forEach((b, i) => { show(i); caption(b.say); }), stop() {} },
      driver: { running: false }, log() {}, workDir: __dirname,
    });
    c.session = { id: 'fixture', purpose: 'ask', display: { bounds: { x: -1600, y: 0, width: 1600, height: 900 } }, image: null, region: null };
    await run(c, events, history);
  } finally {
    if (c?.clearTimer) clearTimeout(c.clearTimer);
    adapter[method] = original;
    [indexPath, controllerPath].forEach((p, i) => { delete require.cache[p]; if (cached[i]) require.cache[p] = cached[i]; });
  }
}

test('shared schema and prompt expose bounded handwriting to structured providers', () => {
  const schema = REPLY_JSON_SCHEMA.properties.beats.items.properties.marks.items;
  assert.ok(schema.properties.kind.enum.includes('write'));
  assert.ok(schema.properties.kind.enum.includes('note'));
  assert.equal(schema.properties.text.maxLength, 400);
  assert.deepEqual(schema.properties.x.type, ['number', 'null']);
  assert.match(SYSTEM_PROMPT, /Do not put requested handwriting only in details/);
  assert.match(buildUserPrompt({ question: 'write the formula', hasImage: false }), /write marks with x=null,y=null/);
});

test('writing validates text, coordinates and continuation while retaining the mark budget', () => {
  assert.equal(sanitizeAnnotation(write('')), null);
  assert.equal(sanitizeAnnotation(write({ text: 'not a string' })), null);
  assert.equal(sanitizeAnnotation(write('x', { x: 0.2, y: null })), null);
  assert.equal(sanitizeAnnotation(write('x', { x: NaN, y: NaN })), null);
  assert.equal(sanitizeAnnotation(write('x', { kind: 'note' })), null);
  const note = sanitizeAnnotation(write('x\\n= 2\u0007', { kind: 'note', x: 2, y: -1 }));
  assert.deepEqual([note.x, note.y, note.text], [1, 0, 'x\n= 2']);
  assert.equal(sanitizeAnnotation(write('x'.repeat(600))).text.length, 400);
  assert.equal(sanitizeAnnotation(write('x')).x, null);
  const result = sanitizeReply({ ...rawReply(), beats: [{ say: 'Working.', marks: Array.from({ length: 30 }, () => write('x = 7')), focus: [] }] });
  assert.equal(result.reply.annotations.length, LIMITS.annotations);
});

// Non-maths writing requests: maths ones go to the checked solver (see math-board-flow.test.js).
test('structured Claude and Codex answers render real pen strokes through the shared path', async () => {
  for (const provider of ['claude', 'codex']) {
    let calls = 0;
    await withController(provider, async (req) => {
      calls++;
      assert.equal(req.schema, REPLY_JSON_SCHEMA);
      assert.equal(req.image, null);
      assert.ok(req.signal instanceof AbortSignal);
      return { ok: true, raw: rawReply(), meta: { provider } };
    }, async (c, events, history) => {
      await c.respond('Write out the working shown here for me', { spoken: false });
      assert.equal(calls, 1, provider);
      const draws = events.filter((e) => e.ch === 'draw');
      const items = draws.flatMap((e) => e.data.items);
      assert.equal(items.length, 2, provider);
      assert.ok(items.every((i) => i.kind === 'write' && i.strokes.length > 3 && i.strokes.flat().every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))));
      assert.equal(items[0].boardId, items[1].boardId);
      assert.ok(items[1].y > items[0].y + items[0].height);
      assert.equal(items[0].x, 800); // overlay-local, independent of display's negative screen origin
      assert.ok(draws[1].data.append);
      assert.ok(draws.every((e) => e.data.ttlMs === 300000));
      assert.equal(c.clearTimer._idleTimeout, 300000);
      assert.equal(history[0].wrote, '2x = 14 | x = 7'); // once, and kept apart so it is never cut off the answer
      assert.equal(history[0].provider, provider);
      assert.equal(c.pendingTask, null);
      assert.equal(c.state, 'idle');
    });
  }
});

test('Codex writing respects source grounding and selected-region placement', async () => {
  let calls = 0;
  await withController('codex', async () => {
    calls++;
    return { ok: true, raw: rawReply({ status: 'observed', entities: [
      { id: 'equation', label: '2x + 3 = 17', bounds: [0.1, 0.1, 0.5, 0.2], parts: [] },
    ], relations: [], unknowns: [] }), meta: {} };
  }, async (c, events) => {
    c.session.image = Buffer.from('synthetic image, transport mocked');
    c.session.region = { x: 200, y: 100, width: 400, height: 300 };
    await c.respond('Write a short note beside this', { spoken: false });
    assert.equal(calls, 1);
    const item = events.find((e) => e.ch === 'draw').data.items[0];
    assert.equal(item.x, 400);
    assert.equal(item.y, 160);
  });
});

test('unrepaired Codex source evidence never reaches the handwriting overlay', async () => {
  let calls = 0;
  await withController('codex', async () => {
    calls++;
    return { ok: true, raw: rawReply(), meta: {} };
  }, async (c, events) => {
    c.session.image = Buffer.from('synthetic image, transport mocked');
    await c.respond('Write a label beside this', { spoken: false });
    assert.equal(calls, 2, 'one bounded source repair');
    assert.equal(events.some((e) => e.ch === 'draw'), false);
    assert.equal(c.session.wrote, undefined);
    assert.match(events.filter((e) => e.ch === 'card').at(-1).data.reply.speech, /couldn't reliably match/);
  });
});

test('Stop cancels pending Codex writing and rejects late playback marks', async () => {
  let release, signal;
  await withController('codex', (req) => {
    signal = req.signal;
    return new Promise((resolve) => { release = () => resolve({ ok: true, raw: rawReply(), meta: {} }); });
  }, async (c, events) => {
    const pending = c.respond('Write out the formula', { spoken: false });
    await new Promise((resolve) => setImmediate(resolve));
    c.stopAll();
    assert.equal(signal.aborted, true);
    release(); await pending;
    assert.equal(events.some((e) => e.ch === 'draw'), false);
    const reply = sanitizeReply(rawReply()).reply;
    c.speech.speakBeats = async (_beats, show, caption) => { c.stopAll(); show(0); caption('late sentence'); };
    await c.playBeats(c.session, reply.beats, true);
    assert.equal(events.some((e) => e.ch === 'draw'), false);
    assert.equal(events.some((e) => e.ch === 'caption' && e.data === 'late sentence'), false);
  });
});
