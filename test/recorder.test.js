'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Loads the renderer's Recorder into a bare window and feeds it synthetic microphone frames.
function loadRecorder() {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'common', 'recorder.js'), 'utf8'), { window, Math, Float32Array, Uint8Array, ArrayBuffer, DataView });
  return window.Recorder;
}
const FRAME = 1024;
const RATE = 16000;
/** A frame of "speech" at a given RMS level (a 220 Hz tone stands in for a voice). */
const tone = (rms, n) => Float32Array.from({ length: FRAME }, (_, i) => Math.SQRT2 * rms * Math.sin(2 * Math.PI * 220 * (n * FRAME + i) / RATE));
const seconds = (s) => Math.round((s * RATE) / FRAME);

function record(Recorder, parts) {
  const r = new Recorder();
  Object.assign(r, { active: true, chunks: [], samples: 0, autoStop: false, maxSilentMs: 600000, floor: 0, floorFrames: 0, heardSpeech: false, lastVoiceMs: 0, voicedFrames: 0, firstVoicedChunk: -1, lastVoicedChunk: -1 });
  let n = 0;
  const marks = {};
  for (const [name, rms, secs] of parts) {
    marks[name] = n;
    for (let i = 0; i < seconds(secs); i++) r.frame(tone(rms, n++));
  }
  return { result: r.stopTrimmed(), marks, total: n };
}
const keptFrom = (result, total) => total - (result.wav.length - 44) / 2 / FRAME; // first frame kept

test('a quiet first word (mic gain still ramping up) is kept, not cut off', () => {
  const Recorder = loadRecorder();
  // Room hiss, then "Write…" at low gain, then the rest of the sentence at normal level.
  const { result, marks, total } = record(Recorder, [['hiss', 0.002, 0.6], ['quiet word', 0.01, 0.5], ['speech', 0.05, 2.5], ['after', 0.002, 0.4]]);
  assert.ok(result.heardSpeech);
  assert.ok(keptFrom(result, total) <= marks['quiet word'], `kept from frame ${keptFrom(result, total)}, quiet word starts at ${marks['quiet word']}`);
});

test('even quieter openings keep 1.5 s before the first clear word', () => {
  const Recorder = loadRecorder();
  const { result, marks, total } = record(Recorder, [['hiss', 0.002, 2], ['whisper', 0.005, 1], ['speech', 0.05, 2]]);
  assert.ok(result.heardSpeech);
  assert.ok(keptFrom(result, total) <= marks.speech - seconds(1.4));
});

test('a quiet speaker held for seconds is still sent for recognition, a blip is not', () => {
  const Recorder = loadRecorder();
  const quiet = record(Recorder, [['hiss', 0.002, 0.5], ['soft voice', 0.0045, 3]]).result;
  assert.equal(quiet.heardSpeech, false); // below the level check…
  assert.ok(quiet.ms >= 1200);            // …but long enough that island.js sends it anyway
  assert.equal(quiet.wav.length, 44 + Math.round((3.5 * RATE) / FRAME) * FRAME * 2); // the whole recording
  const blip = record(Recorder, [['hiss', 0.002, 0.6]]).result;
  assert.equal(blip.heardSpeech, false);
  assert.ok(blip.ms < 1200); // a short silent tap stays "silent"
});

test('a microphone setup that fails part-way turns the microphone off again', async () => {
  const track = { stopped: 0, stop() { this.stopped++; } };
  let closed = 0;
  const window = {};
  const navigator = { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } };
  class AudioContext {
    constructor() { this.state = 'running'; }
    createMediaStreamSource() { return { connect() {} }; }
    createScriptProcessor() { throw new Error('NotSupportedError'); }
    close() { closed++; this.state = 'closed'; return Promise.reject(new Error('already closing')); }
  }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'common', 'recorder.js'), 'utf8'),
    { window, navigator, AudioContext, Math, Float32Array, Uint8Array, ArrayBuffer, DataView, Promise });
  const r = new window.Recorder();
  await assert.rejects(r.start(), /NotSupportedError/);
  assert.equal(track.stopped, 1);
  assert.equal(closed, 1);
  assert.equal(r.active, false);
  assert.equal(r.stream ?? null, null);
});
