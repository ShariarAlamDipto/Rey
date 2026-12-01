'use strict';
// Live progress for the maths solver: what the island says while the solution streams in.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mathProgress } = require('../src/main/math/progress');
const { StructuredStream } = require('../src/main/providers/claude');

test('progress follows the solution as it streams', () => {
  assert.equal(mathProgress({ phase: 'thinking', json: '' }), 'Reading the question…');
  assert.equal(mathProgress({ phase: 'output', json: '{"is_math":true,"readable":true,"board":"Edexcel' }), 'Writing the working…');
  assert.equal(mathProgress({ phase: 'output', json: '{"parts":[{"label":"(a)","steps":[' }), 'Working on part (a)…');
  assert.equal(mathProgress({ phase: 'output', json: '{"parts":[{"label":"(a)"},{"label":"(b)","st' }), 'Working on part (b)…');
  assert.equal(mathProgress({ phase: 'output', json: '{"parts":[{"label":"(a)"}],"diagram":{},"tips":[],"beats":["Fir' }), 'Checking the working…');
});

test('a label with odd characters is shortened and never breaks the caption', () => {
  const long = 'x'.repeat(80);
  assert.equal(mathProgress({ phase: 'output', json: `{"parts":[{"label":"${long}","steps":[` }).length <= 40, true);
  assert.equal(mathProgress({ phase: 'output', json: '{"parts":[{"label":"","steps":[' }), 'Writing the working…');
});

test('the structured stream collects tool JSON deltas and reports the phase', () => {
  const seen = [];
  const s = new StructuredStream((p) => seen.push(p));
  const ev = (event) => JSON.stringify({ type: 'stream_event', event });
  s.line(ev({ type: 'content_block_start', content_block: { type: 'thinking' } }));
  s.line(ev({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hmm' } }));
  s.line(ev({ type: 'content_block_start', content_block: { type: 'tool_use', name: 'StructuredOutput' } }));
  s.line(ev({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{"parts":[{"lab' } }));
  s.line(ev({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: 'el":"(a)"' } }));
  s.line('not json');
  assert.deepEqual(seen.map((p) => p.phase), ['thinking', 'output', 'output']);
  assert.equal(seen.at(-1).json, '{"parts":[{"label":"(a)"');
});

test('the structured stream stops collecting past its size limit', () => {
  const seen = [];
  const s = new StructuredStream((p) => seen.push(p), { maxChars: 10 });
  const ev = (d) => JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: d } } });
  s.line(ev('12345678')); s.line(ev('12345678'));
  assert.equal(seen.length, 1);
});

test('diagram item labels are not mistaken for parts (live run, 2026-11-05)', () => {
  const json = '{"parts":[{"label":"(a)"},{"label":"(b)"}],"diagram":{"show":true,"items":[{"label":"y = 2x^2 + 3x - 5"';
  assert.equal(mathProgress({ phase: 'output', json }), 'Drawing the diagram…');
});
