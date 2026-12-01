'use strict';
// Compaction runs after a reply, in the background, so the next question does not wait for it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Conversation, EARLY_COMPACTION_MARGIN, MAX_PROMPT_CHARS } = require('../src/main/conversation');

const turn = (n) => ({ kind: 'ask', question: `question ${n}`, answer: 'x'.repeat(900) });
function conversationOf(chars) {
  const c = new Conversation();
  while (c.turns.reduce((n, t) => n + JSON.stringify({ question: t.question, answer: t.answer }).length + 32, 0) < chars) c.add(turn(c.turns.length));
  return c;
}

test('an early margin asks for compaction before the hard limit does', () => {
  const c = conversationOf(MAX_PROMPT_CHARS - EARLY_COMPACTION_MARGIN + 200);
  assert.equal(c.needsCompaction(), false);
  assert.equal(c.needsCompaction(EARLY_COMPACTION_MARGIN), true);
});

test('prepare with the early margin compacts below that margin', async () => {
  const c = conversationOf(MAX_PROMPT_CHARS - EARLY_COMPACTION_MARGIN + 200);
  await c.prepare({ margin: EARLY_COMPACTION_MARGIN, summarize: async () => 'short summary' });
  assert.equal(c.needsCompaction(EARLY_COMPACTION_MARGIN), false);
  assert.equal(c.summary, 'short summary');
});

function controllerWith(conversation, summarize) {
  const { Controller } = require('../src/main/controller');
  const states = [];
  const store = { settings: { provider: 'claude', useSessionContext: true }, conversation, persistConversation() {}, contextHistory: [] };
  const c = new Controller({ store, ui: { island: (_, p) => states.push(p?.text || p?.state) }, log() {}, workDir: '.' });
  c.summarizeTurns = summarize;
  return { c, states, store };
}

test('a stored reply starts background compaction without changing the island state', async () => {
  const memory = conversationOf(MAX_PROMPT_CHARS - EARLY_COMPACTION_MARGIN + 200);
  let calls = 0;
  const { c, states, store } = controllerWith(memory, async () => { calls += 1; return 'bg summary'; });
  store.onTurnAdded();
  assert.ok(c.backgroundCompaction, 'a background job is running');
  await c.backgroundCompaction.job;
  assert.equal(calls, 1);
  assert.equal(memory.summary, 'bg summary');
  assert.deepEqual(states, [], 'the user is never shown "Organizing…" for background work');
  assert.equal(c.backgroundCompaction, null);
});

test('a question during background compaction waits for it instead of summarising twice', async () => {
  const memory = conversationOf(MAX_PROMPT_CHARS + 500); // over the hard limit: the question needs it
  let calls = 0; let release;
  const gate = new Promise((r) => { release = r; });
  const { c } = controllerWith(memory, async () => { calls += 1; await gate; return 'shared summary'; });
  c.compactInBackground();
  const ready = c.prepareConversation();
  release();
  assert.equal(await ready, true);
  assert.equal(calls, 1, 'one summary call serves both');
  assert.equal(memory.needsCompaction(), false);
});

test('starting another session cancels a background compaction of the old one', async () => {
  const memory = conversationOf(MAX_PROMPT_CHARS - EARLY_COMPACTION_MARGIN + 200);
  const { c } = controllerWith(memory, (data) => new Promise((_, reject) => data.signal.addEventListener('abort', () => reject(new Error('cancelled')))));
  c.compactInBackground();
  const { abort, job } = c.backgroundCompaction;
  c.cancelBackgroundCompaction();
  assert.equal(abort.signal.aborted, true);
  await job;
  assert.equal(c.backgroundCompaction, null);
  assert.equal(memory.summary, '');
});

test('a long summary does not make early compaction fold recent turns on every reply (review, 2026-11-05)', async () => {
  const c = conversationOf(MAX_PROMPT_CHARS - EARLY_COMPACTION_MARGIN + 200);
  let calls = 0;
  await c.prepare({ margin: EARLY_COMPACTION_MARGIN, summarize: async () => { calls += 1; return 's'.repeat(3990); } });
  assert.equal(calls, 1, 'one summary call per background compaction');
  assert.ok(c.turns.length - c.through >= 5, 'the recent window stays verbatim');
  assert.equal(c.needsCompaction(EARLY_COMPACTION_MARGIN), false, 'the next reply does not trigger another one');
});
