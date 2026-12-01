'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Store: AppStore } = require('../src/main/store');
// A restart here is a new Store on the same folder. The app saves turns asynchronously and
// flushes the queue at quit, so "restarting" flushes the stores opened before it.
const opened = new Set();
class Store extends AppStore { constructor(dir) { for (const s of opened) s.flush(); super(dir); opened.add(this); } }
const { Conversation, isCompactCommand, formatConversation, MAX_PROMPT_CHARS, MAX_SUMMARY_CHARS } = require('../src/main/conversation');
const { Controller } = require('../src/main/controller');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rey-saved-'));
const turn = (s, question, answer = 'Agreed.') => s.addHistory({ kind: 'ask', question, answer, provider: 'codex' });

test('new sessions archive, reopen independently, persist and keep saved compression checkpoints', async () => {
  const dir = temp();
  try {
    let s = new Store(dir); const first = s.conversation.id;
    turn(s, 'Orchid spacing is 37 mm');
    await s.conversation.prepare({ force: true, summarize: async () => 'Orchid spacing: exactly 37 mm.', checkpoint: () => s.persistConversation() });
    s.startConversation(); const second = s.conversation.id;
    turn(s, 'The second project is Cedar, 92 mm');
    assert.equal(s.listConversations().length, 2);
    s = new Store(dir); s.loadConversation(first);
    assert.equal(s.conversation.through, 1);
    assert.equal(s.conversation.summary, 'Orchid spacing: exactly 37 mm.');
    assert.doesNotMatch(formatConversation(s.conversation.context()), /Cedar/);
    let calls = 0;
    await s.conversation.prepare({ summarize: async () => { calls++; return 'unexpected'; } });
    assert.equal(calls, 0, 'reopening uses the saved checkpoint without another model call');
    turn(s, 'Make that 38 mm instead');
    s.loadConversation(second);
    assert.match(formatConversation(s.conversation.context()), /Cedar/);
    assert.doesNotMatch(formatConversation(s.conversation.context()), /Orchid/);
    s.loadConversation(first);
    assert.equal(new Store(dir).conversation.id, first);
    assert.equal(new Store(dir).contextHistory.at(-1).question, 'Make that 38 mm instead');
    assert.equal(s.listConversations().filter((m) => m.id === first).length, 1);
    assert.throws(() => s.deleteConversation(first), /inactive/);
    s.deleteConversation(second);
    assert.equal(s.listConversations().length, 1);
    s.clearHistory();
    assert.equal(new Store(dir).listConversations().length, 1);
    assert.equal(fs.readdirSync(s.sessionsDir).length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('invalid paths, corrupt files and failed load commits preserve active session', () => {
  const dir = temp();
  try {
    const s = new Store(dir), id = s.conversation.id;
    turn(s, 'Preserve my first session'); s.startConversation(); turn(s, 'Second session');
    const current = s.conversation.id;
    for (const bad of ['../conversation', '..\\conversation', 'C:\\x', '', id + '.json']) {
      assert.throws(() => s.loadConversation(bad), /identifier/);
      assert.throws(() => s.deleteConversation(bad));
    }
    const archived = path.join(s.sessionsDir, `${id}.json`), original = fs.readFileSync(archived, 'utf8');
    fs.writeFileSync(archived, '{broken');
    assert.throws(() => s.loadConversation(id), /unreadable/);
    assert.equal(s.conversation.id, current);
    fs.writeFileSync(archived, original);
    s.conversationFile = path.join(dir, 'missing', 'conversation.json');
    assert.throws(() => s.loadConversation(id));
    assert.equal(s.conversation.id, current);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('saving off stops archiving and removes active file but keeps explicitly saved older sessions', () => {
  const dir = temp();
  try {
    const s = new Store(dir), saved = s.conversation.id;
    turn(s, 'Saved before opting out'); s.startConversation(); turn(s, 'Memory only');
    s.updateSettings({ persistSession: false }); s.startConversation();
    assert.equal(fs.existsSync(s.conversationFile), false);
    assert.equal(s.listConversations().length, 2);
    s.loadConversation(saved);
    assert.equal(fs.existsSync(s.conversationFile), false);
    s.updateSettings({ useSessionContext: false });
    assert.equal(s.conversation.turns.length, 0);
    assert.throws(() => s.loadConversation(saved), /Enable/);
    s.clearHistory();
    assert.equal(s.listConversations().length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('manual compression is explicit, shrinks context, keeps originals and is cached', async () => {
  for (const s of ['/compact', 'Compress context', 'please compact the conversation.', 'Rey, compress context please']) assert.equal(isCompactCommand(s), true, s);
  for (const s of ['Do not compress context', 'Explain /compact', '/compact delete everything', 'write compress context']) assert.equal(isCompactCommand(s), false, s);
  const m = new Conversation();
  for (let i = 0; i < 8; i++) m.add({ kind: 'ask', question: 'Topic '+i, answer: 'Details '.repeat(100) });
  const before = formatConversation(m.context()).length, originals = JSON.stringify(m.turns); let calls = 0;
  await m.prepare({ force: true, summarize: async () => { calls++; return 'Eight topics discussed. Preserve the agreed measurements.'; } });
  assert.ok(formatConversation(m.context()).length < before / 4);
  assert.equal(JSON.stringify(m.turns), originals);
  await m.prepare({ force: true, summarize: async () => { calls++; return 'unexpected'; } });
  assert.equal(calls, 1);
});

test('oversized single turns and older 12k summaries fit the smaller budget after compression', async () => {
  const m = new Conversation();
  m.add({ kind: 'ask', question: 'Large original', answer: 'x'.repeat(35000) });
  let originals = '';
  await m.prepare({ summarize: async ({ turns }) => { originals = turns[0].answer; return 'Concise summary.'; } });
  assert.equal(originals.length, 35000);
  assert.ok(formatConversation(m.context()).length < MAX_PROMPT_CHARS);
  const legacy = new Conversation({ ...m.snapshot(), summary: 'a'.repeat(12000) });
  assert.equal(legacy.needsCompaction(), true);
  await legacy.prepare({ summarize: async ({ previous, turns }) => { assert.equal(previous.length, 12000); assert.equal(turns.length, 0); return 'Smaller saved summary.'; } });
  assert.ok(legacy.summary.length <= MAX_SUMMARY_CHARS);
  assert.equal(legacy.turns[0].answer.length, 35000);
});

test('loading a session aborts in-flight work and clears all transient screen/approval references', () => {
  const dir = temp();
  try {
    const s = new Store(dir), id = s.conversation.id;
    turn(s, 'old'); s.startConversation(); turn(s, 'new');
    const c = new Controller({ store: s, driver: { running: false }, speech: { stop() {} },
      ui: { island() {}, overlay() {}, visual() {}, overlayInteractive() {} } });
    const pending = new AbortController(); c.abort = pending;
    c.session = { image: 'old screen' }; c.lastShot = c.session; c.pendingTask = 'old action'; c.selectedPart = { id: 'old' };
    assert.equal(c.loadConversation(id).ok, true);
    assert.equal(pending.signal.aborted, true);
    for (const field of ['session', 'lastShot', 'selectedPart', 'pendingTask']) assert.equal(c[field], null);
    assert.equal(c.historyForModel()[0].question, 'old');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
