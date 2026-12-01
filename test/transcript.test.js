'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanTranscript, collapseRepeats } = require('../src/main/transcript');

test('real questions pass through unchanged', () => {
  for (const q of ['Draw me a perfect square', 'Where is the save button?', "What's on my screen right now?", 'আমার স্ক্রিনে কী আছে?']) {
    assert.deepEqual(cleanTranscript(q), { text: q, rejected: null }, q);
  }
});

test('rejects the junk Rey actually received (from the owner\'s log)', () => {
  assert.equal(cleanTranscript('it, it\'s, it\'s, it\'s, it\'s, it\'s, it\'s, it\'s').rejected, 'loop');
  assert.equal(cleanTranscript('It\'s not, it\'s not, it\'s not, it\'s not, it\'s not, it\'s not, it\'s not, it\'s').rejected, 'loop');
  assert.equal(cleanTranscript('——————————…………………').rejected, 'noise');
  assert.equal(cleanTranscript(',').rejected, 'noise');
  assert.equal(cleanTranscript('').rejected, 'empty');
});

test('rejects Whisper silence hallucinations and bracketed non-speech', () => {
  for (const h of ['Thank you.', 'Thanks for watching!', ' you ', '[BLANK_AUDIO]', '(music)', '*sigh*']) {
    assert.notEqual(cleanTranscript(h).rejected, null, h);
  }
  assert.equal(cleanTranscript('Thank you, can you open Notepad?').rejected, null);
});

test('collapses stutter loops inside a real sentence', () => {
  assert.equal(collapseRepeats('open open open open notepad'), 'open notepad');
  assert.equal(collapseRepeats('can you, can you, can you draw a cube'), 'can you draw a cube');
  assert.equal(cleanTranscript('draw a a a a cube please').text, 'draw a cube please');
});

test('settings migration runs by the saved version: turbo/auto -> base/en once', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { Store } = require('../src/main/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-store-'));
  try {
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ whisperModel: 'turbo', language: 'auto', settingsVersion: 4 }));
    const s1 = new Store(dir).settings;
    assert.equal(s1.whisperModel, 'base');
    assert.equal(s1.language, 'en');
    const st = new Store(dir);
    st.updateSettings({ whisperModel: 'turbo' }); // a later explicit choice is respected
    assert.equal(new Store(dir).settings.whisperModel, 'turbo');
    const changed = st.updateSettings({ whisperModel: 'base.en', language: 'en' });
    assert.deepEqual(changed.rejected, []);
    assert.equal(new Store(dir).settings.whisperModel, 'base.en');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
