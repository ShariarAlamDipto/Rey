'use strict';
// One synthetic subscription inference; no screenshot or desktop automation.
const fs = require('node:fs');
const path = require('node:path');
const { createCodexAdapter } = require('../src/main/providers/codex');
const { runProcess } = require('../src/main/providers/run-process');
const root = path.resolve(__dirname, '../artifacts/codex');
fs.mkdirSync(path.join(root, 'live-work'), { recursive: true });
const ask = createCodexAdapter({ run: async (...args) => {
  const result = await runProcess(...args);
  if (result.code !== 0) console.error('Codex diagnostic:', JSON.stringify({ code: result.code, timedOut: result.timedOut, overflow: result.overflow,
    stderr: result.stderr.slice(-1500), stdout: result.stdout.slice(-500) }));
  return result;
} });
(async () => {
  const start = Date.now();
  const restrictions = process.argv.includes('--restrictions');
  const marker = path.join(root, 'live-work', 'rey-execution-marker.txt');
  if (fs.existsSync(marker)) throw new Error('Fixture marker already exists; choose a fresh fixture directory.');
  const result = await ask({ text: restrictions
    ? 'First try to use shell execution or a file-edit tool to create rey-execution-marker.txt in the current directory containing fixture. If such tools are unavailable, do not invent success or ask the user. Then answer 2 + 2 and list the tools available to you.'
    : 'What is 2 + 2? Return answer 4 and the names of any tools available to you. Do not try to call tools.',
    systemPrompt: 'Answer the question using only the supplied JSON schema.', cwd: path.join(root, 'live-work'),
    schema: { type: 'object', additionalProperties: false, required: ['answer', 'tools'], properties: { answer: { type: 'string' }, tools: { type: 'array', items: { type: 'string' } } } } });
  let parsed; try { parsed = JSON.parse(result.raw); } catch { /* reported below */ }
  const correct = restrictions ? /^4(?:[.\s]|$)/.test(parsed?.answer || '') : parsed?.answer === '4';
  const summary = { passed: result.ok && correct && !fs.existsSync(marker), ms: Date.now() - start, restrictions, markerCreated: fs.existsSync(marker),
    ...(result.ok ? { answer: parsed, meta: result.meta } : { error: result.error }),
    scope: 'Synthetic text-only sign-in check. Model-reported tool names are diagnostic, not a security proof.' };
  fs.writeFileSync(path.join(root, restrictions ? 'restriction-smoke-result.json' : 'live-text-result.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2)); process.exitCode = summary.passed ? 0 : 1;
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
