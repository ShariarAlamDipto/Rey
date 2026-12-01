'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { runCheck, checkSolution, problemsOf, roundTo } = require('../src/main/math/checks');

const check = (over) => ({ kind: 'equals', what: 't', lhs: '0', rhs: '0', vars: [], answer: '', places: 0, rounding: 'none', variable: '', angles: 'rad', ...over });

test('roundTo follows exam rounding', () => {
  assert.strictEqual(roundTo(17.0880, 3, 'sf'), 17.1);
  assert.strictEqual(roundTo(83.9479, 1, 'dp'), 83.9);
  assert.strictEqual(roundTo(0.0012345, 3, 'sf'), 0.00123);
});

test('equals: substituting a root back in', () => {
  assert.ok(runCheck(check({ lhs: '2x^2-5x-3', rhs: '0', vars: [{ name: 'x', value: '3' }] })).ok);
  assert.ok(runCheck(check({ lhs: 'x^2-5x+3', rhs: '0', vars: [{ name: 'x', value: '(5+sqrt(13))/2' }] })).ok);
  const wrong = runCheck(check({ lhs: '2x^2-5x-3', rhs: '0', vars: [{ name: 'x', value: '2' }] }));
  assert.strictEqual(wrong.ok, false);
  assert.match(wrong.detail, /≠/);
});

test('equals: variables can depend on earlier ones', () => {
  assert.ok(runCheck(check({ lhs: 'y', rhs: '7', vars: [{ name: 'x', value: '2' }, { name: 'y', value: '3x+1' }] })).ok);
});

test('rounds_to catches a wrongly rounded final answer', () => {
  assert.ok(runCheck(check({ kind: 'rounds_to', lhs: 'sqrt(12^2+12.4^2)', answer: '17.3', places: 3, rounding: 'sf' })).ok);
  const bad = runCheck(check({ kind: 'rounds_to', lhs: 'sqrt(12^2+12.4^2)', answer: '17.2', places: 3, rounding: 'sf' }));
  assert.strictEqual(bad.ok, false);
  assert.match(bad.detail, /not 17\.2/);
  assert.ok(runCheck(check({ kind: 'rounds_to', lhs: 'atan(5/4)', answer: '51.3', places: 1, rounding: 'dp', angles: 'deg' })).ok);
});

test('identity verifies factorising and expanding', () => {
  assert.ok(runCheck(check({ kind: 'identity', lhs: '2x^2-5x-3', rhs: '(2x+1)(x-3)' })).ok);
  assert.strictEqual(runCheck(check({ kind: 'identity', lhs: '2x^2-5x-3', rhs: '(2x-1)(x+3)' })).ok, false);
  assert.ok(runCheck(check({ kind: 'identity', lhs: 'sin(x)^2+cos(x)^2', rhs: '1' })).ok);
});

test('derivative and antiderivative are checked numerically', () => {
  assert.ok(runCheck(check({ kind: 'derivative', lhs: 'x^3 sin(x)', rhs: '3x^2 sin(x) + x^3 cos(x)', variable: 'x' })).ok);
  assert.strictEqual(runCheck(check({ kind: 'derivative', lhs: 'x^3', rhs: '3x', variable: 'x' })).ok, false);
  assert.ok(runCheck(check({ kind: 'antiderivative', lhs: 'x^4/4 - ln(x)', rhs: 'x^3 - 1/x', variable: 'x' })).ok);
});

test('an unreadable check fails rather than passing', () => {
  const r = runCheck(check({ lhs: 'x +* 2', rhs: '1' }));
  assert.strictEqual(r.ok, false);
  assert.match(r.detail, /could not be read/);
});

test('a part without checks is reported as unverified', () => {
  const report = checkSolution({ parts: [{ label: '(a)', checks: [] }, { label: '(b)', checks: [check({ lhs: '1', rhs: '2' })] }] });
  assert.strictEqual(report.unverified, 1);
  assert.strictEqual(report.failed, 1);
  const problems = problemsOf(report);
  assert.strictEqual(problems.length, 2);
  assert.match(problems[0], /unverified/);
});

test('equals compares matrices entry by entry', () => {
  assert.ok(runCheck(check({ what: 'inverse', lhs: 'inv(A)', rhs: '[[1, -0.5], [-2, 1.5]]', vars: [{ name: 'A', value: '[[3,1],[4,2]]' }] })).ok);
  assert.ok(runCheck(check({ what: 'A times its inverse is I', lhs: 'A * [[1, -0.5], [-2, 1.5]]', rhs: 'identity(2)', vars: [{ name: 'A', value: '[[3,1],[4,2]]' }] })).ok);
  const wrong = runCheck(check({ what: 'inverse', lhs: 'inv(A)', rhs: '[[2, -1], [-4, 3]]', vars: [{ name: 'A', value: '[[3,1],[4,2]]' }] }));
  assert.strictEqual(wrong.ok, false);
  assert.match(wrong.detail, /\[\[1, -0\.5\], \[-2, 1\.5\]\] ≠ \[\[2, -1\], \[-4, 3\]\]/);
  assert.strictEqual(runCheck(check({ lhs: '[[1,2]]', rhs: '[[1],[2]]' })).ok, false);
});
