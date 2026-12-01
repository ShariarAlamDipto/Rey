'use strict';
// Diagnoses the microphone path: plays a sentence through the speakers with the Windows voice
// and checks whether (A) Rey's own recorder hears it and (B) it still does while Windows
// online dictation is listening too. Usage: node scripts/launch.js scripts/mic-check.js

const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { OnlineListener } = require('../src/main/listen-online');

const speak = (text) => new Promise((resolve) => {
  const p = spawn('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Volume=100; $s.Speak('${text}')`], { windowsHide: true });
  p.on('close', resolve);
});

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media'));
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  await win.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'island', 'island.html'));
  const record = async (ms) => win.webContents.executeJavaScript(`(async () => {
    const r = new Recorder(); let peak = 0;
    r.onLevel = (v) => { peak = Math.max(peak, v); };
    try { await r.start({ autoStop: false, maxSilentMs: 1e9 }); } catch (e) { return { error: e.name + ': ' + e.message }; }
    await new Promise((res) => setTimeout(res, ${ms}));
    const out = r.stopTrimmed();
    return { heard: out.heardSpeech, voicedMs: out.voicedMs, peak: Math.round(peak * 100) / 100 };
  })()`);

  const quiet = await record(1500);
  process.stdout.write(`room only        : ${JSON.stringify(quiet)}\n`);

  const a = record(5000);
  await new Promise((r) => setTimeout(r, 400));
  await speak('Hello Rey, please draw a blue square on my screen.');
  process.stdout.write(`A recorder alone : ${JSON.stringify(await a)}\n`);

  const online = new OnlineListener({ onPhrase: (t) => process.stdout.write(`  online phrase: ${t}\n`) });
  online.warmUp();
  await online.refresh();
  const started = await online.start();
  const b = record(5000);
  await new Promise((r) => setTimeout(r, 400));
  await speak('Hello Rey, please draw a blue square on my screen.');
  await new Promise((r) => setTimeout(r, 600));
  const fin = await online.stop();
  process.stdout.write(`B recorder + win : ${JSON.stringify(await b)}\n`);
  process.stdout.write(`B windows online : start=${JSON.stringify(started)} final=${JSON.stringify(fin)}\n`);
  online.dispose();
  app.exit(0);
});
