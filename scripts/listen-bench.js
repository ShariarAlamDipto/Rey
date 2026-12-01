'use strict';
// Speech-recognition bench on this PC: speaks teaching-style questions with Rey's Piper voice
// (with the soft lead-in a real press has), then transcribes each clip with every installed
// Whisper model, with and without Rey's vocabulary prompt, and reports word accuracy and time.
// Usage: node scripts/listen-bench.js
// English-only comparison without vocabulary hints: node scripts/listen-bench.js --english --no-prompt
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { whisperArgs } = require('../src/main/speech');

const PACKS = path.join(process.env.APPDATA, 'Rey', 'voice-packs');
const PIPER = path.join(PACKS, 'piper-runtime', 'piper', 'piper.exe');
const VOICE = path.join(PACKS, 'voices', 'en_US-hfc_female-medium.onnx');
const CLI = path.join(PACKS, 'whisper-runtime', 'Release', 'whisper-cli.exe');
const MODELS = [
  ['base', path.join(PACKS, 'whisper-base', 'ggml-base-q5_1.bin')],
  ['base.en', path.join(PACKS, 'whisper-base.en', 'ggml-base.en-q5_1.bin')],
  ['turbo', path.join(PACKS, 'whisper-turbo', 'ggml-large-v3-turbo-q5_0.bin')],
].filter(([name, f]) => fs.existsSync(f) && (!process.argv.includes('--english') || name !== 'turbo'));

const LINES = [
  'Write the solution next to the existing solution on the screen.',
  'Rey, what does single precision and double precision mean in this description?',
  'Use LDRH to load the halfword into register R1, then add five.',
  'Can you write it for me on the screen?',
  'Explain the bearing of C from A and draw the North line.',
  'What is the difference between dot word and dot hword in ARM assembly?',
];

const words = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
/** Word accuracy = 1 - word edit distance / reference length. */
function accuracy(ref, hyp) {
  const a = words(ref); const b = words(hyp);
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return Math.max(0, 1 - d[a.length][b.length] / a.length);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-listen-bench-'));
const clips = LINES.map((text, i) => {
  const file = path.join(dir, `clip-${i}.wav`);
  execFileSync(PIPER, ['--model', VOICE, '--output_file', file], { input: text, stdio: ['pipe', 'ignore', 'ignore'] });
  return { text, file };
});

const PROMPT = process.argv.find((a) => a.startsWith('--prompt='))?.slice(9) || 'Rey. ARM assembly, LDR, LDRH, halfword, precision, bearing, North line.';
for (const [name, model] of MODELS) {
  for (const prompt of process.argv.includes('--no-prompt') ? [null] : [null, PROMPT]) {
    let total = 0; let ms = 0;
    const out = [];
    for (const c of clips) {
      const args = whisperArgs({ model, file: c.file, language: 'en' });
      if (prompt) args.push('--prompt', prompt);
      const t = Date.now();
      const r = spawnSync(CLI, args, { cwd: path.dirname(CLI), encoding: 'utf8' });
      ms += Date.now() - t;
      const hyp = r.stdout.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
      const acc = accuracy(c.text, hyp);
      total += acc;
      out.push(`    ${(acc * 100).toFixed(0).padStart(3)}%  ${hyp}`);
    }
    process.stdout.write(`${name}${prompt ? ' + prompt' : ''}: accuracy ${((100 * total) / clips.length).toFixed(1)}%, ${(ms / clips.length / 1000).toFixed(2)} s per clip\n${out.join('\n')}\n`);
  }
}
fs.rmSync(dir, { recursive: true, force: true });
