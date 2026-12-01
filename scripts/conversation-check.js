'use strict';
// Five text-only Codex calls: record, compress, recall, reset, reload and recall.
// No user screen, microphone, desktop input, normal app bootstrap or real preferences.
const fs = require('node:fs');
const path = require('node:path');
const { Store } = require('../src/main/store');
const { askProvider, summarizeConversation } = require('../src/main/providers');
const { formatConversation } = require('../src/main/conversation');
const root = path.resolve(__dirname, '../artifacts/conversation');
fs.mkdirSync(root, { recursive: true });
const directory = fs.mkdtempSync(path.join(root, 'fixture-'));
const checks = [];
const check = (name, passed, detail) => checks.push({ name, passed: Boolean(passed), detail });

(async () => {
  let store = new Store(directory);
  const ask = async (question) => {
    const res = await askProvider({ provider: 'codex', question, history: store.conversation.context(question),
      image: null, settings: store.settings, cwd: directory });
    if (!res.ok) throw new Error(res.error);
    const text = [res.reply.speech, res.reply.details].filter(Boolean).join('\n');
    store.addHistory({ kind: 'ask', question, answer: text, provider: 'codex' });
    return text;
  };
  await ask('For this conversation, my project codename is Orchid and its spacing is exactly 37 mm. Remember both for later.');
  const id = store.conversation.id;
  for (let i=0;i<24;i++) store.addHistory({ kind: 'ask', question: `Fixture discussion ${i}`, answer: `We discussed unrelated sample ${i}.`, provider: 'local' });
  const before = formatConversation(store.conversation.context()).length;
  await store.conversation.prepare({ force: true,
    summarize: (data) => summarizeConversation({ ...data, provider: 'codex', settings: store.settings, cwd: directory }),
    checkpoint: () => store.persistConversation() });
  const after = formatConversation(store.conversation.context()).length;
  check('live compression reduces history while preserving every original turn', after < before && store.conversation.turns.length === 25, { beforeChars: before, afterChars: after, summarizedTurns: store.conversation.through });
  store = new Store(directory); // same active conversation, fresh app Store instance
  check('session identity survives restart', store.conversation.id === id);
  await store.conversation.prepare({ summarize: () => { throw new Error('saved checkpoint unexpectedly recompressed'); } });
  check('compression checkpoint is reused after restart', store.conversation.through === 25);
  const recalled = await ask('What project codename and exact spacing did I give you at the beginning?');
  check('early facts survive 24 intervening turns and restart', /orchid/i.test(recalled) && /37|thirty[ -]seven/i.test(recalled), recalled);
  store.startConversation();
  check('explicit reset gives a new session and empty context', store.conversation.id !== id && store.contextHistory.length === 0);
  const fresh = await ask('What project codename and spacing did I tell you earlier? If I have not told you in this conversation, say you do not know.');
  check('new session does not inherit old facts', !/orchid|37|thirty[ -]seven/i.test(fresh), fresh);
  store.loadConversation(id);
  check('saved earlier session can be loaded with its original checkpoint', store.conversation.id === id && store.conversation.through === 25);
  const resumed = await ask('What project codename and exact spacing did we agree on in this session?');
  check('loaded session remembers its own facts', /orchid/i.test(resumed) && /37|thirty[ -]seven/i.test(resumed), resumed);
})().catch((error) => check('check completes', false, error.message)).finally(() => {
  const result = { passed: checks.length === 8 && checks.every((r) => r.passed), provider: 'codex', scope: 'Synthetic text only; five provider calls including one compression call; no user data or desktop actions.', checks };
  fs.writeFileSync(path.join(root, 'live-results.json'), JSON.stringify(result, null, 2)+'\n');
  if (path.dirname(directory) === root) fs.rmSync(directory, { recursive: true, force: true });
  console.log(JSON.stringify(result, null, 2)); process.exitCode = result.passed ? 0 : 1;
});
