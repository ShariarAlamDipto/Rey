'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseKeys, sanitizeDriveStep, isSpokenYes, DRIVE_JSON_SCHEMA } = require('../src/main/drive-actions');
const { registerWithFallbacks, prettyAccel, CANDIDATES } = require('../src/main/hotkeys');
const { VoicePacks, CATALOG, VOICES, STARTER } = require('../src/main/voice-packs');
const { piperLengthScale } = require('../src/main/speech');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const step = (action, status = 'continue') => ({ status, speech: 'doing it', action: { kind: 'none', x: 0, y: 0, text: '', keys: '', scroll: 0, target: '', risky: false, ...action } });

test('key combos parse to virtual keys; Windows key and secure combos are refused', () => {
  assert.deepEqual(parseKeys('ctrl+s'), { ok: true, vks: [0x11, 0x53], combo: 'ctrl+s' });
  assert.deepEqual(parseKeys('Enter').vks, [0x0d]);
  assert.equal(parseKeys('win+r').ok, false);
  assert.equal(parseKeys('ctrl+alt+delete').ok, false);
  assert.equal(parseKeys('ctrl+a+b').ok, false);
  assert.equal(parseKeys('ctrl+banana').ok, false);
});

test('drive steps reject off-screen coordinates, oversized text and unknown kinds', () => {
  const click = sanitizeDriveStep(step({ kind: 'click', x: 1.4, y: -0.2, target: 'File menu' }));
  assert.equal(click.ok, false);
  assert.equal(sanitizeDriveStep(step({ kind: 'click', x: Number.NaN, y: 0.5 })).ok, false);
  assert.equal(sanitizeDriveStep(step({ kind: 'run_shell' })).ok, false);
  assert.equal(sanitizeDriveStep(step({ kind: 'type', text: '' })).ok, false);
  assert.equal(sanitizeDriveStep(step({ kind: 'type', text: 'x'.repeat(600) })).ok, false);
  assert.equal(sanitizeDriveStep('{bad json').ok, false);
  const done = sanitizeDriveStep(step({ kind: 'click', x: 0.5, y: 0.5 }, 'done'));
  assert.equal(done.step.action.kind, 'none', 'a finished step never acts');
});

test('consequential actions are flagged risky even if the model says otherwise', () => {
  const risky = (a) => sanitizeDriveStep(step(a)).step.action.risky;
  assert.equal(risky({ kind: 'click', x: 0.5, y: 0.5, target: 'Send button' }), true);
  assert.equal(risky({ kind: 'click', x: 0.5, y: 0.5, target: 'Delete account' }), true);
  assert.equal(risky({ kind: 'key', keys: 'alt+f4' }), true);
  assert.equal(risky({ kind: 'key', keys: 'ctrl+enter' }), true);
  assert.equal(risky({ kind: 'type', text: 'hello\nworld' }), true);
  assert.equal(risky({ kind: 'click', x: 0.5, y: 0.5, target: 'Notepad' }), true);
  assert.equal(risky({ kind: 'click', x: 0.5, y: 0.5, target: 'OK', risky: true }), true);
});

test('spoken confirmation only accepts clear yeses', () => {
  for (const yes of ['yes', 'okay', 'go ahead', 'Sure.']) assert.equal(isSpokenYes(yes), true, yes);
  for (const no of ['no', 'not now', 'yesterday I', '', 'what?', 'yes but do not send', 'go ahead please wait']) assert.equal(isSpokenYes(no), false, no);
});

test('drive schema is strict for Codex', () => {
  assert.equal(DRIVE_JSON_SCHEMA.additionalProperties, false);
  const a = DRIVE_JSON_SCHEMA.properties.action;
  assert.deepEqual([...a.required].sort(), Object.keys(a.properties).sort());
});

test('hotkeys fall back when a combo is taken (e.g. Claude desktop owns Ctrl+Alt+Space)', () => {
  const taken = new Set(['Control+Alt+R', 'Control+Alt+T']);
  const registered = [];
  const { active, conflicts } = registerWithFallbacks((accel) => {
    if (taken.has(accel)) return false;
    registered.push(accel);
    return true;
  }, { voice: () => {}, type: () => {}, stop: () => {} });
  assert.equal(active.voice, CANDIDATES.voice[1]);
  assert.equal(active.type, CANDIDATES.type[1]);
  assert.equal(active.stop, CANDIDATES.stop[0]);
  assert.deepEqual(conflicts, ['Control+Alt+R', 'Control+Alt+T']);
  assert.equal(new Set(registered).size, registered.length, 'no accelerator registered twice');
});

test('user override is tried first; all-taken leaves the action unset', () => {
  const r1 = registerWithFallbacks(() => true, { voice: () => {} }, { voice: 'Alt+Shift+V' });
  assert.equal(r1.active.voice, 'Alt+Shift+V');
  const r2 = registerWithFallbacks(() => false, { voice: () => {} });
  assert.equal(r2.active.voice, null);
  assert.equal(prettyAccel('Control+Alt+R'), 'Ctrl+Alt+R');
});

test('voice pack catalog pins https URLs and sha256 hashes', () => {
  for (const [id, item] of Object.entries(CATALOG)) {
    assert.match(item.url, /^https:\/\//, id);
    assert.match(item.sha256, /^[0-9a-f]{64}$/, id);
  }
  for (const [name, v] of Object.entries(VOICES)) {
    assert.match(v.onnx, /^[0-9a-f]{64}$/, name);
    assert.match(v.json, /^[0-9a-f]{64}$/, name);
  }
});

test('voice pack jobs expand the starter bundle and skip what is installed', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-packs-'));
  try {
    const packs = new VoicePacks(root);
    const jobs = packs.jobs([...STARTER]);
    assert.equal(jobs.length, 5); // whisper zip, base model, piper zip, voice onnx + json
    assert.ok(jobs.reduce((n, job) => n + job.bytes, 0) < 170_000_000, 'default offline voice bundle stays compact');
    assert.ok(jobs.every((j) => j.dest.startsWith(root)));
    fs.mkdirSync(packs.dir('whisper-runtime'));
    fs.writeFileSync(path.join(packs.dir('whisper-runtime'), 'x'), '');
    assert.equal(packs.jobs(['whisper-runtime']).length, 0);
    assert.throws(() => packs.jobs(['voice:../../evil']), /unknown voice/);
    assert.throws(() => packs.jobs(['nope']), /unknown pack/);
    assert.deepEqual(packs.status().voices, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('piper speed mapping stays within safe bounds', () => {
  assert.equal(piperLengthScale(0), 1);
  assert.ok(piperLengthScale(6) < 1 && piperLengthScale(6) >= 0.6);
  assert.ok(piperLengthScale(-5) > 1 && piperLengthScale(-5) <= 1.4);
  assert.equal(piperLengthScale('junk'), 1);
});

test('drag needs both ends; whisper runs without loop-prone options', () => {
  const ok = sanitizeDriveStep(step({ kind: 'drag', x: 0.1, y: 0.2, x2: 0.9, y2: 0.4, target: 'slider' }));
  assert.equal(ok.ok, true);
  assert.equal(ok.step.action.x2, 0.9);
  // Safety policy: a drag that would end off the captured display is refused, not clamped.
  assert.equal(sanitizeDriveStep(step({ kind: 'drag', x: 0.1, y: 0.2, x2: 1.5, y2: 0.4, target: 'slider' })).ok, false);
  assert.equal(sanitizeDriveStep(step({ kind: 'drag', x: 0.1, y: 0.2, x2: Number.NaN, y2: 0.4 })).ok, false);
  const { whisperArgs, wavSeconds } = require('../src/main/speech');
  const args = whisperArgs({ model: 'm.bin', file: 'a.wav', language: '' });
  assert.ok(!args.includes('-ac') && !args.includes('--prompt'), 'no shrunken context or prompt (they caused loops)');
  assert.deepEqual(args.slice(args.indexOf('-l'), args.indexOf('-l') + 4), ['-l', 'en', '-mc', '0']);
  assert.equal(wavSeconds(Buffer.alloc(44 + 32000)), 1);
});
