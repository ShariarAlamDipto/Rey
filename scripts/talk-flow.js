'use strict';
// Push-to-talk flow through the real Controller with stubbed audio/recognisers (no network,
// no AI calls). Proves: the mic only runs while talking, silence and junk never reach the AI,
// online dictation falls back to the local recording, and a tap never starts listening.
// Usage: node scripts/launch.js scripts/talk-flow.js

const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Controller } = require('../src/main/controller');
const { Store } = require('../src/main/store');

const results = [];
const check = (name, pass, detail = '') => results.push({ name, pass: Boolean(pass), detail });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-talk-'));
  const store = new Store(dir);
  const island = [];
  const islandMsgs = [];       // [channel, payload]
  let micReply = null;         // what the stub island answers on mic:stop
  let transcript = '';         // what the stub Whisper "hears"
  let onlineResult = { ok: true, text: '' };
  let onlineDelay = 0;         // how long the stub Windows dictation takes to answer the release
  const asked = [];
  const logs = [];

  const online = { blocked: null, start: async () => ({ ok: true }), stop: async () => { await wait(onlineDelay); return onlineResult; }, cancel: () => {} };
  let speechStops = 0;
  const speech = { stop: () => { speechStops += 1; }, transcribe: async () => ({ ok: true, text: transcript, engine: 'whisper' }), speakStream: () => ({ push() {}, end() {}, done: Promise.resolve() }) };
  let controller;
  controller = new Controller({
    store, speech, online, desktop: { request: async () => ({ ok: false }) }, driver: { running: false, stop: () => {} },
    workDir: dir, log: (m) => logs.push(m),
    ui: {
      island: (ch, p) => {
        island.push(ch);
        islandMsgs.push([ch, p]);
        const talk = controller.talk;
        if (ch === 'mic:stop' && talk && micReply) {
          setTimeout(() => (micReply === 'silent' ? controller.onNoSpeech({ sessionId: talk.id }) : controller.onAudio({ sessionId: talk.id, wav: new Uint8Array(4000) })), 20);
        }
      },
      card: () => {}, hideCard: () => {}, overlay: () => {}, visual: () => {}, coverDisplay: () => {}, overlayInteractive: () => {},
    },
  });
  // Intercept the AI step (both the fast streamed path and the structured one).
  controller.respond = async (q) => { asked.push(q); controller.setState('idle'); };
  controller.ask = controller.respond;

  const say = async ({ engine = 'whisper', reply = 'wav', heard = '', onlineRes = null }) => {
    store.updateSettings({ listenEngine: engine === 'online' ? 'auto' : 'whisper' });
    online.blocked = null;
    micReply = reply; transcript = heard; if (onlineRes) onlineResult = onlineRes;
    await controller.beginTalk({ withScreen: false });
    await wait(30);
    await controller.endTalk();
    await wait(30);
  };

  try {
    island.length = 0;
    controller.tapIsland();
    check('tapping the island never turns the mic on', !island.includes('mic:start') && controller.state === 'idle');

    await say({ reply: 'silent' });
    check('silent press: no AI request', asked.length === 0 && controller.state === 'idle', logs.at(-1));

    await say({ heard: "it, it's, it's, it's, it's, it's, it's, it's" });
    check('Whisper loop "it\'s, it\'s, it\'s…": no AI request', asked.length === 0, logs.at(-1));

    await say({ heard: '——————————…………………' });
    check('punctuation-only transcript: no AI request', asked.length === 0, logs.at(-1));

    await say({ heard: 'Thank you.' });
    check('silence hallucination "Thank you.": no AI request', asked.length === 0, logs.at(-1));

    await say({ heard: 'Draw me a cube' });
    check('real question is asked once', asked.length === 1 && asked[0] === 'Draw me a cube', JSON.stringify(asked));

    await say({ engine: 'online', reply: 'wav', heard: 'unused', onlineRes: { ok: true, text: "What's on my screen?" } });
    check('online dictation text is used directly', asked.at(-1) === "What's on my screen?", JSON.stringify(asked.at(-1)));

    await say({ engine: 'online', reply: 'wav', heard: 'Open Notepad', onlineRes: { ok: false, reason: 'privacy' } });
    check('online refused (privacy off) -> local recording is transcribed instead', asked.at(-1) === 'Open Notepad', JSON.stringify(asked.at(-1)));

    // The owner's PC: Windows dictation never answers and gives up after 2.5 s (44 of 44 presses).
    // Whisper's text must go through as soon as it is ready, not after that wait.
    onlineDelay = 2500;
    let t = Date.now();
    await say({ engine: 'online', reply: 'wav', heard: 'What is LDRH', onlineRes: { ok: false, reason: 'timeout' } });
    let ms = Date.now() - t;
    check('Windows dictation silent -> Whisper text is used without waiting for it', asked.at(-1) === 'What is LDRH' && ms < 1000, `${ms} ms, ${JSON.stringify(asked.at(-1))}`);
    // Windows answering quickly with text still wins.
    onlineDelay = 10;
    await say({ engine: 'online', reply: 'wav', heard: 'unused', onlineRes: { ok: true, text: 'Explain the CPSR' } });
    check('Windows dictation answering first is still used', asked.at(-1) === 'Explain the CPSR', JSON.stringify(asked.at(-1)));
    onlineDelay = 0;

    const before = asked.length;
    micReply = 'wav'; transcript = 'copy this';
    await controller.beginTalk({ withScreen: false });
    controller.cancelTalk();
    await wait(50);
    check('talk key used in a shortcut (cancel): nothing is asked', asked.length === before && !controller.talk);

    // Arming: the mic opens the instant the talk key goes down, before it's known to be a hold.
    controller.setState('speaking');
    island.length = 0; islandMsgs.length = 0;
    let stops = speechStops;
    controller.armTalk();
    controller.disarmTalk();
    check('a tap or Right Ctrl + C: the armed mic is closed and Rey keeps talking', island.join() === 'mic:arm,mic:cancel' && speechStops === stops && controller.state === 'speaking' && !controller.talk && !controller.armed, island.join());
    controller.setState('idle');

    island.length = 0; islandMsgs.length = 0;
    micReply = 'wav'; transcript = 'what is this'; store.updateSettings({ listenEngine: 'whisper' });
    controller.armTalk();
    const armedId = islandMsgs[0] && islandMsgs[0][1].sessionId;
    await wait(150);
    await controller.beginTalk({ withScreen: false });
    const startMsg = islandMsgs.find(([ch]) => ch === 'mic:start');
    check('held: the talk keeps the armed recording (same id), so the first word is kept', armedId && controller.talk && controller.talk.id === armedId && startMsg && startMsg[1].sessionId === armedId && !island.includes('mic:cancel'), island.join());
    check('held: the utterance is timed from the key going down', controller.talk && Date.now() - controller.talk.startedAt >= 140);
    await controller.endTalk(); await wait(30);
    check('held: the question is asked once', asked.at(-1) === 'what is this');

    island.length = 0;
    controller.setState('driving');
    controller.armTalk();
    check('while Rey is driving, the talk key never opens the mic (it means stop)', !island.includes('mic:arm') && !controller.armed);
    controller.setState('idle');

    island.length = 0;
    controller.armTalk();
    controller.stopAll({ quiet: true });
    check('Stop while armed closes the mic', island.includes('mic:cancel') && !controller.armed);

    island.length = 0;
    controller.armTalk();
    await wait(2100);
    check('armed with no release ever reported: the mic closes by itself after 2 s', island.join() === 'mic:arm,mic:cancel' && !controller.armed, island.join());

    island.length = 0;
    controller.stopAll();
    check('Stop leaves the mic off', !island.includes('mic:start') && !controller.talk);
  } catch (err) {
    check('talk flow run', false, err.stack);
  }

  fs.rmSync(dir, { recursive: true, force: true });
  for (const r of results) process.stdout.write(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? ` — ${r.detail}` : ''}\n`);
  const failed = results.filter((r) => !r.pass).length;
  process.stdout.write(`\n${results.length - failed}/${results.length} passed\n`);
  app.exit(failed ? 1 : 0);
});
