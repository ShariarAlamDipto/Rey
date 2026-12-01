'use strict';
// Repro: "draw this shape" through the real Controller with a generated triangle screen.
// Prints what was sent to the provider and what came back. Usage: node scripts/launch.js scripts/repro-draw-this.js
const { app, screen } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const providers = require('../src/main/providers');

app.whenReady().then(async () => {
  const sent = [];
  const realAsk = providers.askProvider;
  providers.askProvider = async (req) => { sent.push({ hasImage: Boolean(req.image), requireGrounding: req.requireGrounding, model: req.settings.claudeModel }); return realAsk(req); };
  const { Controller } = require('../src/main/controller');
  const { Store } = require('../src/main/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-repro-'));
  const store = new Store(dir);
  store.updateSettings({ provider: 'claude', speak: false });
  let card = null;
  const c = new Controller({
    store, speech: { stop() {}, speakBeats: async () => {}, speakStream: () => ({ push() {}, end() {}, done: Promise.resolve() }) },
    online: { blocked: null }, desktop: { request: async () => ({ ok: false }) }, driver: { running: false, stop() {} }, workDir: dir,
    log: (m) => process.stdout.write(`log: ${m}\n`),
    ui: { island() {}, card: (v, d) => { if (v === 'reply' && (d.reply || d.error)) card = d; }, hideCard() {}, overlay() {}, coverDisplay() {}, overlayInteractive() {}, visual() {}, buddy() {} },
  });
  c.session = { id: 'r', purpose: 'ask', display: screen.getPrimaryDisplay(), cursor: null, region: null, image: fs.readFileSync(path.join(process.env.TEMP, 'rey-shape.jpg')), imageSize: { width: 1366, height: 768 }, at: Date.now() };
  await c.respond('draw this shape', { spoken: true });
  process.stdout.write(`sent: ${JSON.stringify(sent)}\n`);
  process.stdout.write(`reply: ${JSON.stringify(card && (card.error || { speech: card.reply.speech, visual: card.reply.visual && card.reply.visual.objects.map((o) => o.shape), obs: card.reply.observation && card.reply.observation.status }))}\n`);
  app.exit(0);
});
