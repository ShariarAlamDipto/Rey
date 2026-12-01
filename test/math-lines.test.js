'use strict';
// Line-by-line checks: every line of the working is tested, not only the final answer.
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkLines } = require('../src/main/math/line-checks');
const { checkSolution, problemsOf } = require('../src/main/math/checks');

const eq = (vars, lhs = '0', rhs = '0', angles = 'rad') => ({ kind: 'equals', what: 'fixture', lhs, rhs, vars: Object.entries(vars).map(([name, value]) => ({ name, value })), answer: '', places: 0, rounding: 'none', variable: '', angles });
const part = (calcs, checks) => ({ label: '', checks, steps: calcs.map((calc) => ({ working: calc, reason: '', marks: '', calc })) });
const statuses = (p) => checkLines(p).map((l) => l.status);

test('a slip in the middle of a linear solution is caught on its own line', () => {
  const p = part(['2x + 3 = 11', '2x = 7', 'x = 4'], [eq({ x: '4' }, '2x+3', '11')]);
  assert.deepEqual(statuses(p), ['ok', 'failed', 'ok']);
  assert.match(checkLines(p)[1].detail, /does not hold at x = 4/);
});

test('a quadratic: factorised form and both roots check; a wrong root does not', () => {
  const roots = [eq({ x: '2' }, 'x^2-5x+6', '0'), eq({ x: '3' }, 'x^2-5x+6', '0')];
  assert.deepEqual(statuses(part(['x^2 - 5x + 6 = 0', '(x - 2)(x - 3) = 0', 'x = 2 or x = 3'], roots)), ['ok', 'ok', 'ok']);
  assert.deepEqual(statuses(part(['(x - 2)(x - 3) = 0', 'x = 2 or x = -3'], roots)), ['ok', 'failed']);
});

test('an expansion chain: each "= …" line must equal the line above', () => {
  const p = part(['(x + 3)^2 - 2x', '= x^2 + 6x + 9 - 2x', '= x^2 + 4x + 6'], []);
  assert.deepEqual(statuses(p), ['unchecked', 'ok', 'failed']);
  assert.match(checkLines(p)[2].detail, /not equal to the line above/);
});

test('cosine rule with rounding: arithmetic lines and the rounded answer check', () => {
  const ac = 'sqrt(89 + 33.8)';
  const p = part(['AC^2 = 5^2 + 8^2 - 2(5)(8)cos(100)', '= 89 + 13.89', 'AC^2 = 102.89', 'AC = 10.1', 'AC = 10.8'],
    [eq({ AC: 'sqrt(89 - 80cos(100))' }, 'AC^2', '89 - 80cos(100)', 'deg')]);
  assert.deepEqual(statuses(p), ['ok', 'ok', 'ok', 'ok', 'failed']);
  void ac;
  // Rounded working still catches a real slip (13.89 miscopied as 18.89).
  assert.equal(checkLines(part(['AC^2 = 89 - 80cos(100)', '= 89 + 18.89'], [eq({ AC: '1' }, '1', '1', 'deg')]))[1].status, 'failed');
});

test('a rearranged equation with no solved unknowns is checked against the line above', () => {
  const p = part(['3y + 2x = 12', '3y = 12 - 2x', 'y = 4 - (2/3)x', 'y = 4 - 2x'], []);
  assert.deepEqual(statuses(p), ['unchecked', 'ok', 'ok', 'unchecked']);
});

test('words, inequalities and notation the calculator lacks are unchecked, never failed', () => {
  assert.deepEqual(statuses(part(['', 'x > 3', 'dy/dx = 6x', 'Let x be the width'], [eq({ x: '4' })])), ['unchecked', 'unchecked', 'unchecked', 'unchecked']);
});

test('a wrong line counts in the report and asks the repair to fix it', () => {
  const report = checkSolution({ parts: [part(['2x + 3 = 11', '2x = 7', 'x = 4'], [eq({ x: '4' }, '2x+3', '11')])] });
  assert.equal(report.failed, 0); // the final answer is right...
  assert.equal(report.linesFailed, 1); // ...but line 2 is not
  assert.match(problemsOf(report).join('\n'), /line 2 of the working is wrong/);
});

// Review findings (2026-11-03): no false passes from exact data, no false failures on correct working.
test('short decimals are exact data: a wrong product still fails', () => {
  assert.deepEqual(statuses(part(['0.5 * 8 = 6', '0.2 * 10 = 3', '0.5 * 8 = 4'], [])), ['failed', 'failed', 'ok']);
  assert.equal(statuses(part(['x = 0.3'], [eq({ x: '0.5' })]))[0], 'failed'); // 0.3 is not 0.5 "rounded"
  assert.equal(statuses(part(['2x = 0.6'], [eq({ x: '0.5' })]))[0], 'failed');
});

test('integers rounded to significant figures pass; a near integer is unchecked, not failed', () => {
  assert.equal(statuses(part(['A = 1234.5', 'A = 1230'], [eq({ A: '1234.5' })]))[1], 'ok');
  assert.equal(statuses(part(['= 1234.5 * 1', '= 1230'], []))[1], 'ok');
  assert.equal(statuses(part(['n = 12.4 + 0.3', 'n = 13'], []))[1], 'unchecked'); // maybe "nearest whole number"
});

test('a root the checks did not bind, or one rejected later, is not crossed out', () => {
  const one = [eq({ x: '2' }, 'x^2-5x+6', '0')];
  assert.deepEqual(statuses(part(['x^2 - 5x + 6 = 0', 'x = 2 or x = 3'], one)), ['ok', 'unchecked']);
  assert.equal(statuses(part(['x = 0 or x = 2'], one))[0], 'unchecked'); // e.g. x = 0 rejected on the next line
  assert.equal(statuses(part(['x = 5 or x = 7'], one))[0], 'failed'); // no piece holds at the checked x = 2
  assert.equal(statuses(part(['x = 2'], one))[0], 'ok');
});

test('domain assumptions (lengths, logs) are unchecked rather than failed', () => {
  assert.deepEqual(statuses(part(['sqrt(x^2)', '= x'], [])), ['unchecked', 'unchecked']);
  assert.deepEqual(statuses(part(['sqrt(x^2)', '= 2x'], [])), ['unchecked', 'failed']);
});

test('rounded constants in symbolic lines, and trig in either unit', () => {
  assert.equal(statuses(part(['pi * r^2', '= 3.14 * r^2'], []))[1], 'ok');
  assert.equal(statuses(part(['pi * r^2', '= 3.41 * r^2'], []))[1], 'failed');
  assert.equal(statuses(part(['sin(30) = 0.5'], [eq({ x: '1' })]))[0], 'ok'); // part checks said rad
  assert.equal(statuses(part(['sin(30) = 0.7'], [eq({ x: '1' })]))[0], 'failed');
});
