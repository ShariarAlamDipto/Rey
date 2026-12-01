'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { solveMath, verificationNote } = require('../src/main/math/solve');
const { sanitizeSolution, normalizeMarks, solutionText } = require('../src/main/math/math-schema');

const check = (over) => ({ kind: 'equals', what: 'substitute', lhs: '2x^2-5x-3', rhs: '0', vars: [{ name: 'x', value: '3' }], answer: '', places: 0, rounding: 'none', variable: '', angles: 'rad', ...over });
const solution = (checks) => ({
  is_math: true, readable: true, board: 'Cambridge IGCSE 0580 (Extended)', topic: 'Quadratics', question: 'Solve $2x^2-5x-3=0$',
  parts: [{ label: '', steps: [{ working: '$(2x+1)(x-3)=0$', reason: 'factorise', marks: 'm1' }, { working: '$x=-\\frac{1}{2}$ or $x=3$', reason: '', marks: 'a1a1' }],
    answer: '$x=-\\frac{1}{2}$, $x=3$', say_answer: 'x equals minus a half or 3', checks }],
  tips: ['Give both roots.'], beats: ['Factorise first.', 'So x is minus a half or three.'], assumptions: [], unreadable: [],
});
const fake = (...replies) => {
  const calls = [];
  return { calls, call: async (req) => { calls.push(req); const r = replies[calls.length - 1]; return r instanceof Error ? { ok: false, error: r.message } : { ok: true, raw: r, meta: { inTokens: 10, outTokens: 5 } }; } };
};
const base = { provider: 'claude', question: 'solve 2x^2-5x-3=0', jpeg: null, settings: {}, cwd: '.' };

test('a solution whose checks pass is returned after one request', async () => {
  const f = fake(solution([check(), check({ kind: 'identity', lhs: '2x^2-5x-3', rhs: '(2x+1)(x-3)', vars: [] })]));
  const res = await solveMath({ ...base, call: f.call });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(f.calls.length, 1);
  assert.strictEqual(res.report.passed, 2);
  assert.strictEqual(res.repairUsed, false);
  assert.strictEqual(res.solution.parts[0].steps[1].marks, 'A1 A1');
});

test('a failed check triggers exactly one repair, which is kept when better', async () => {
  const f = fake(solution([check({ vars: [{ name: 'x', value: '2' }] })]), solution([check()]));
  const res = await solveMath({ ...base, call: f.call });
  assert.strictEqual(f.calls.length, 2);
  assert.match(f.calls[1].text, /FAILED/);
  assert.strictEqual(res.report.failed, 0);
  assert.strictEqual(res.repairUsed, true);
  assert.match(verificationNote(res.report, true), /re-worked/);
});

test('missing checks count as unverified and ask for a repair', async () => {
  const f = fake(solution([]), solution([]));
  const res = await solveMath({ ...base, call: f.call });
  assert.strictEqual(f.calls.length, 2);
  assert.match(f.calls[1].text, /unverified/);
  assert.strictEqual(res.report.unverified, 1);
  assert.match(verificationNote(res.report, true), /could not check/);
});

test('a worse repair does not replace the first attempt', async () => {
  const f = fake(solution([check(), check({ lhs: '1', rhs: '2', vars: [] })]), solution([check({ lhs: '1', rhs: '2', vars: [] }), check({ lhs: '3', rhs: '4', vars: [] })]));
  const res = await solveMath({ ...base, call: f.call });
  assert.strictEqual(res.report.failed, 1);
  assert.match(verificationNote(res.report, true), /did not agree/);
});

test('not maths falls back; provider errors pass through', async () => {
  const notMath = await solveMath({ ...base, call: fake({ ...solution([]), is_math: false }).call });
  assert.strictEqual(notMath.notMath, true);
  const err = await solveMath({ ...base, call: fake(new Error('Claude Code took too long to answer.')).call });
  assert.deepStrictEqual(err, { ok: false, error: 'Claude Code took too long to answer.' });
});

test('an unreadable question is not repaired or guessed', async () => {
  const f = fake({ ...solution([]), readable: false, parts: [], unreadable: ['the power of x'] });
  const res = await solveMath({ ...base, call: f.call });
  assert.strictEqual(f.calls.length, 1);
  assert.strictEqual(res.solution.readable, false);
});

test('sanitising drops unknown marks, bad checks and control characters', () => {
  assert.strictEqual(normalizeMarks('m1a1 cao'), 'M1 A1 cao');
  assert.strictEqual(normalizeMarks('dm1 A1ft B2 hello'), 'dM1 A1ft B2');
  const s = sanitizeSolution({ ...solution([check(), { kind: 'eval', lhs: 'x' }, check({ vars: [{ name: '__proto__', value: '1' }] })]), question: 'a\u0001b' });
  assert.strictEqual(s.solution.parts[0].checks.length, 2);
  assert.deepStrictEqual(s.solution.parts[0].checks[1].vars, []);
  assert.strictEqual(s.solution.question, 'ab');
  assert.match(solutionText(s.solution), /Answer: x=-\\frac\{1\}\{2\}, x=3/);
});
