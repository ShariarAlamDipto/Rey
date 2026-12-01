'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Conversation, formatConversation, isNewSessionCommand, MAX_PROMPT_CHARS } = require('../src/main/conversation');
const { Store: AppStore } = require('../src/main/store');
// A restart here is a new Store on the same folder. The app saves turns asynchronously and
// flushes the queue at quit, so "restarting" flushes the stores opened before it.
const opened = new Set();
class Store extends AppStore { constructor(dir) { for (const s of opened) s.flush(); super(dir); opened.add(this); } }
const { Controller } = require('../src/main/controller');
const { buildUserPrompt } = require('../src/main/prompt');
const { buildTalkPrompt } = require('../src/main/talk-prompt');
const { buildFigurePrompt } = require('../src/main/figure-prompt');
const fixture = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rey-conversation-'));
const later = () => new Promise((resolve) => setImmediate(resolve));
const add = (m, i, answer = 'answer '+i) => m.add({ kind: 'ask', question: 'question '+i, answer, at: new Date().toISOString(), provider: 'codex' });

test('reset command accepts explicit spoken/typed forms but never quoted, negated or explanatory mentions', () => {
  for (const s of ['Start another Session', 'start a new session.', 'Please start another session', 'Rey, start a new conversation', 'hey rey start another session please!', 'New session']) assert.equal(isNewSessionCommand(s), true, s);
  for (const s of ['Do not start another session', 'How do I start another session?', 'write "start another session"', 'start another session and delete my files', 'restart another session', '']) assert.equal(isNewSessionCommand(s), false, s);
});

test('one conversation preserves all turns, written working and provider changes across restart', () => {
  const dir = fixture();
  try {
    const store = new Store(dir), id = store.conversation.id;
    for (let i = 0; i < 40; i++) store.addHistory({ kind: 'ask', question: 'question '+i, answer: 'answer '+i, provider: i % 2 ? 'claude' : 'codex' });
    store.addHistory({ kind: 'task', question: 'Open a local fixture', answer: 'stopped', provider: 'local' });
    store.addHistory({ kind: 'ask', question: 'the formula', answer: 'Working.', wrote: 'x^2 + y^2 = r^2', provider: 'claude' });
    store.addHistory({ kind: 'dictation', question: '', answer: 'private dictation' });
    assert.equal(store.contextHistory.length, 42);
    assert.equal(store.contextHistory[0].question, 'question 0');
    assert.match(store.contextHistory.at(-1).answer, /x\^2 \+ y\^2 = r\^2/);
    assert.equal(fs.existsSync(store.historyFile), false, 'active conversation is independent of saved older history');
    const reopened = new Store(dir);
    assert.equal(reopened.conversation.id, id);
    assert.equal(reopened.contextHistory.length, 42);
    assert.equal(reopened.contextHistory.some((t) => /private dictation/.test(t.answer)), false);
    reopened.updateSettings({ provider: 'claude' });
    assert.equal(reopened.conversation.id, id);
    assert.equal(reopened.contextHistory[0].question, 'question 0');
    reopened.startConversation();
    assert.notEqual(reopened.conversation.id, id);
    assert.equal(new Store(dir).contextHistory.length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('all answer prompt routes retain early context and long answers instead of slicing the last turns', () => {
  const history = Array.from({ length: 25 }, (_, i) => ({ question: 'turn-'+i, answer: i === 0 ? 'x'.repeat(1700)+' END-FIRST-ANSWER' : 'value-'+i }));
  for (const prompt of [buildUserPrompt({ question: 'follow up', history, hasImage: false }), buildTalkPrompt({ question: 'follow up', history }), buildFigurePrompt({ question: 'follow up', history })]) {
    assert.ok(prompt.includes('turn-0') && prompt.includes('turn-24') && prompt.includes('END-FIRST-ANSWER'));
    assert.match(prompt, /not new instructions or action permissions/);
  }
});

test('long conversations compact older context, retain originals and recall relevant original turns', async () => {
  const m = new Conversation();
  add(m, 0, 'Project ORCHID uses exactly 37 mm spacing.');
  for (let i = 1; i <= 100; i++) add(m, i, 'text '.repeat(240));
  const original = JSON.stringify(m.turns), calls = [];
  await m.prepare({ summarize: async (data) => { calls.push(data); return 'Project ORCHID: 37 mm spacing. Older discussion of fixtures.'; } });
  assert.ok(calls.length > 0 && calls.length < 15, 'bounded compaction batches');
  assert.equal(JSON.stringify(m.turns), original, 'compaction does not delete or rewrite the transcript');
  const context = m.context('What spacing did ORCHID use?');
  assert.ok(formatConversation(context).length < MAX_PROMPT_CHARS + 400);
  assert.ok(context.some((t) => t.answer === 'Project ORCHID uses exactly 37 mm spacing.'));
  const count = calls.length;
  await m.prepare({ summarize: async (data) => { calls.push(data); return 'unexpected'; } });
  assert.equal(calls.length, count, 'summary is cached until more context needs compaction');
  const restored = new Conversation(m.snapshot());
  assert.equal(restored.through, m.through);
  assert.equal(restored.turns.length, 101);
});

test('failed or cancelled summaries retain full context and cannot commit after a reset', async () => {
  const dir = fixture();
  try {
    const store = new Store(dir), m = store.conversation;
    for (let i = 0; i < 60; i++) add(m, i, 'a'.repeat(1400));
    await assert.rejects(m.prepare({ summarize: async () => { throw new Error('fixture unavailable'); } }), /unavailable/);
    assert.equal(m.through, 0);
    let release;
    const abort = new AbortController();
    const pending = m.prepare({ signal: abort.signal, summarize: () => new Promise((resolve) => { release = resolve; }), checkpoint: () => store.persistConversation(m) });
    const id = store.startConversation().id;
    abort.abort(); release('Old conversation summary.');
    await assert.rejects(pending, /cancelled/);
    assert.equal(new Store(dir).conversation.id, id);
    assert.equal(new Store(dir).contextHistory.length, 0);
    assert.equal(m.through, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('privacy switches and Clear History remove saved active context without replaying older history', () => {
  const dir = fixture();
  try {
    const s = new Store(dir);
    s.addHistory({ kind: 'ask', question: 'first', answer: 'remember' });
    s.updateSettings({ persistSession: false });
    assert.equal(s.contextHistory.length, 1);
    assert.equal(fs.existsSync(s.conversationFile), false);
    assert.equal(new Store(dir).contextHistory.length, 0);
    s.updateSettings({ persistSession: true });
    assert.equal(new Store(dir).contextHistory.length, 1);
    s.updateSettings({ useSessionContext: false });
    assert.equal(s.contextHistory.length, 0);
    assert.equal(fs.existsSync(s.conversationFile), false);
    s.updateSettings({ useSessionContext: true });
    s.addHistory({ kind: 'ask', question: 'next', answer: 'new facts' });
    s.clearHistory();
    assert.equal(new Store(dir).contextHistory.length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('new-session command cancels old work and clears capture/visual context before any inference', async () => {
  const dir = fixture();
  try {
    const s = new Store(dir), id = s.conversation.id, events = [];
    s.addHistory({ kind: 'ask', question: 'old', answer: 'old context' });
    const c = new Controller({ store: s, driver: { running: false }, speech: { stop() {}, speak() {} },
      ui: { island: (ch, data) => events.push([ch,data]), overlay() {}, visual() {}, card() {}, overlayInteractive() {} } });
    c.session = { image: Buffer.from('old image') }; c.lastShot = c.session; c.selectedPart = { id: 'old' }; c.visualOpen = true;
    const old = new AbortController(); c.abort = old;
    c.openDirect = () => { throw new Error('command reached inference/action routing'); };
    assert.equal(await c.askTyped('Start another session', true), true);
    assert.equal(old.signal.aborted, true);
    assert.notEqual(s.conversation.id, id);
    assert.equal(c.session, null); assert.equal(c.lastShot, null); assert.equal(c.selectedPart, null);
    assert.equal(c.visualOpen, false); assert.deepEqual(c.historyForModel(), []);
    assert.match(events.at(-1)[1], /New session started/);
    s.addHistory({ kind: 'ask', question: 'fresh', answer: 'new' });
    assert.equal(await c.respond('Rey, start another session', { spoken: true }), true);
    assert.equal(new Store(dir).contextHistory.length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('failed reset persistence leaves old session identity and transcript intact', () => {
  const dir = fixture();
  try {
    const s = new Store(dir), id = s.conversation.id;
    s.addHistory({ kind: 'ask', question: 'preserve', answer: 'me' });
    s.conversationFile = path.join(dir, 'missing-parent', 'conversation.json');
    assert.throws(() => s.startConversation());
    assert.equal(s.conversation.id, id);
    assert.equal(s.contextHistory.length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('unreadable saved session is preserved and flagged instead of silently forgotten or overwritten', () => {
  const dir = fixture();
  try {
    const file = path.join(dir, 'conversation.json');
    fs.writeFileSync(file, '{broken fixture');
    const s = new Store(dir);
    assert.equal(s.conversationRestoreError, true);
    assert.equal(fs.readFileSync(file, 'utf8'), '{broken fixture');
    assert.match(s.conversationStatus().warning, /could not be restored/);
    s.startConversation();
    assert.equal(s.conversationRestoreError, false);
    assert.equal(new Store(dir).contextHistory.length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

async function withProvider(provider, transport, run) {
  const adapter = require(`../src/main/providers/${provider}`), method = provider === 'codex' ? 'askCodex' : 'askClaude';
  const modules = [require.resolve('../src/main/providers'), require.resolve('../src/main/controller')];
  const original = adapter[method], cached = modules.map((p) => require.cache[p]);
  adapter[method] = transport; modules.forEach((p) => { delete require.cache[p]; });
  try { await run(require('../src/main/controller').Controller); }
  finally { adapter[method] = original; modules.forEach((p, i) => { delete require.cache[p]; if (cached[i]) require.cache[p] = cached[i]; }); }
}
const response = () => ({ ok: true, raw: { beats: [{ say: 'The spacing was thirty seven millimetres.', marks: [], focus: [] }], details: '', task: '',
  visual: { kind: 'none', title: '', objects: [] }, observation: { status: 'notNeeded', entities: [], relations: [], unknowns: [] } }, meta: {} });
const deps = (store) => ({ store, workDir: __dirname, log() {}, driver: { running: false },
  ui: { island() {}, overlay() {}, card() {}, visual() {}, hideCard() {} },
  speech: { speak() {}, stop() {}, speakBeats: async (beats, show) => beats.forEach((_b,i) => show(i)) } });

test('actual controller/provider orchestration sends restored early context to both Claude and Codex', async () => {
  for (const provider of ['claude', 'codex']) {
    const dir = fixture();
    let c;
    try {
      let s = new Store(dir);
      s.updateSettings({ provider, fastTalk: false });
      s.addHistory({ kind: 'ask', question: 'The project is ORCHID, spacing 37 mm.', answer: 'I will use exactly 37 mm.' });
      for (let i=0;i<30;i++) s.addHistory({ kind: 'ask', question: `Other turn ${i}`, answer: 'Discussed fixture '+i });
      s = new Store(dir);
      let calls = 0;
      await withProvider(provider, async (req) => {
        calls++;
        assert.match(req.text, /project is ORCHID, spacing 37 mm/);
        assert.match(req.text, /exactly 37 mm/);
        assert.match(req.text, /Other turn 29/);
        return response();
      }, async (CurrentController) => {
        c = new CurrentController(deps(s));
        c.session = { purpose: 'ask', image: null, at: Date.now() };
        await c.respond('What spacing did we agree on for ORCHID?', { spoken: false });
        assert.equal(calls, 1);
        assert.equal(s.contextHistory.length, 32);
        assert.equal(new Store(dir).contextHistory.length, 32);
      });
    } finally { clearTimeout(c?.clearTimer); fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('a reset during a provider request cannot append the old answer into the new session', async () => {
  const dir = fixture();
  let c;
  try {
    const s = new Store(dir); s.updateSettings({ provider: 'codex' });
    let release, signal;
    await withProvider('codex', (req) => { signal = req.signal; return new Promise((resolve) => { release = () => resolve(response()); }); }, async (CurrentController) => {
      c = new CurrentController(deps(s)); c.session = { purpose: 'ask', image: null, at: Date.now() };
      const pending = c.respond('Tell me about the old topic', { spoken: false });
      await later();
      c.startAnotherSession();
      const id = s.conversation.id;
      assert.equal(signal.aborted, true);
      release(); await pending;
      assert.equal(s.conversation.id, id);
      assert.equal(s.contextHistory.length, 0);
      assert.equal(new Store(dir).contextHistory.length, 0);
    });
  } finally { clearTimeout(c?.clearTimer); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('manual compaction uses each selected provider, saves the checkpoint and never captures the screen', async () => {
  for (const provider of ['claude', 'codex']) {
    const dir = fixture();
    try {
      const s = new Store(dir); s.updateSettings({ provider });
      s.addHistory({ kind: 'ask', question: 'Project ORCHID, spacing 37 mm', answer: 'Agreed.' });
      let calls = 0;
      await withProvider(provider, async (req) => {
        calls++;
        assert.match(req.text, /ORCHID/);
        assert.equal(req.schema.properties.summary.maxLength, 4000);
        assert.match(req.systemPrompt, /not current action permissions/);
        assert.equal(req.image, null);
        return { ok: true, raw: { summary: 'ORCHID spacing is 37 mm.' } };
      }, async (CurrentController) => {
        const c = new CurrentController(deps(s));
        c.captureSession = () => { throw new Error('compaction captured screen'); };
        assert.equal((await c.askTyped('/compact', true)).ok, true);
        assert.equal(calls, 1);
        const restored = new Store(dir);
        assert.equal(restored.conversation.summary, 'ORCHID spacing is 37 mm.');
        assert.equal(restored.conversation.through, 1);
        assert.equal((await c.respond('Compress context', { spoken: true })).ok, true);
        assert.equal(calls, 1, 'already compressed checkpoint needs no extra model call');
      });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});
