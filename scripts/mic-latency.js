'use strict';
// How long from "talk key down" until the microphone delivers sound, on this PC, the way Rey
// opens it (fresh getUserMedia + AudioContext every press) versus keeping it open between presses.
// Usage: node scripts/launch.js scripts/mic-latency.js
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PAGE = `<!doctype html><meta charset="utf-8"><script>
const CONSTRAINTS = { audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
// Fresh open, as recorder.start() does: resolves at the first frame that isn't all zeros.
async function cold() {
  const t0 = performance.now();
  const stream = await navigator.mediaDevices.getUserMedia(CONSTRAINTS);
  const tStream = performance.now() - t0;
  const ctx = new AudioContext({ sampleRate: 16000 });
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(1024, 1, 1);
  const r = await new Promise((res) => {
    let first = null;
    proc.onaudioprocess = (e) => {
      const d = e.inputBuffer.getChannelData(0);
      const now = performance.now() - t0;
      if (first === null) first = now;
      if (d.some((v) => v !== 0)) res({ stream: tStream, firstFrame: first, firstSound: now });
    };
    src.connect(proc); proc.connect(ctx.destination);
    setTimeout(() => res({ stream: tStream, firstFrame: first, firstSound: null }), 5000);
  });
  proc.disconnect(); stream.getTracks().forEach((t) => t.stop()); await ctx.close();
  return r;
}
</script>`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media'));
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rey-mic-')), 'p.html');
  fs.writeFileSync(file, PAGE);
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  await win.loadFile(file);
  const f = (v) => (v === null ? '  none' : `${Math.round(v)}`.padStart(5) + ' ms');
  const { captureDisplay, displayUnderCursor } = require('../src/main/capture');
  const { talkImageSize } = require('../src/main/talk-prompt');
  const capture = async () => {
    const { display } = displayUnderCursor();
    const t = Date.now();
    const px = { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) };
    const r = await captureDisplay(display, null, { exactSize: talkImageSize(px) });
    return { ms: Date.now() - t, ok: r.ok };
  };
  for (const withShot of [false, true]) {
    for (const gap of [0, 0, 3000, 3000]) {
      await sleep(gap);
      // As a press does: the mic is asked for first, the screenshot starts right after.
      const mic = win.webContents.executeJavaScript('cold()');
      const shot = withShot ? capture() : Promise.resolve(null);
      const [r, s] = await Promise.all([mic, shot]);
      process.stdout.write(`${withShot ? 'with screenshot' : 'mic alone      '} gap ${gap / 1000}s: device open ${f(r.stream)}, first sound ${f(r.firstSound)}${s ? `   (screenshot ${s.ms} ms)` : ''}\n`);
    }
  }
  app.exit(0);
});
