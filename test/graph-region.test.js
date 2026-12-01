'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { computeRegion, splitInequality } = require('../src/main/graph/graph-region');

const MAP = { xMin: -1, xMax: 8, yMin: -1, yMax: 7 };
const ineq = (original, solved_for, op, expr) => ({ original, solved_for, op, expr });
const region = (inequalities, o = {}) => computeRegion({ inequalities, shade: 'unwanted', integer_points: false, objective: '', goal: 'none', label: 'R', ...o }, MAP, 'rad');
const r6 = (v) => Math.round(v * 1e6) / 1e6 + 0; // + 0 turns -0 into 0
const round = (pts) => pts.map(([x, y]) => [r6(x), r6(y)]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);

// The classic IGCSE region: x >= 0, y >= 1, x + y <= 6, y <= 2x.
const R1 = [ineq('x >= 0', 'x', '>=', '0'), ineq('y >= 1', 'y', '>=', '1'), ineq('x + y <= 6', 'y', '<=', '6 - x'), ineq('y <= 2x', 'y', '<=', '2x')];

test('splits inequalities in any spelling', () => {
  assert.deepStrictEqual(splitInequality('2x + 3y ≤ 12'), { lhs: '2x + 3y ', op: '<=', rhs: ' 12' });
  assert.deepStrictEqual(splitInequality('y=>1').op, '>=');
  assert.throws(() => splitInequality('1 < x < 3'), /single inequality/);
});

test('the region has the exact corners of the triangle', () => {
  const r = region(R1);
  assert.deepStrictEqual(round(r.vertices), [[0.5, 1], [2, 4], [5, 1]]);
  assert.strictEqual(r.wanted.length, 1);
  assert.strictEqual(r.unwanted.length, 4);
});

test('a wrongly rearranged inequality is refused, not drawn', () => {
  // -2y < 4 rearranges to y > -2 (the sign flips): y < -2 is the classic mistake.
  assert.throws(() => region([ineq('-2y < 4', 'y', '<', '-2')]), /does not match/);
  assert.doesNotThrow(() => region([ineq('-2y < 4', 'y', '>', '-2')]));
  assert.throws(() => region([ineq('x + y <= 6', 'y', '<', '6 - x')]), /strict or not/);
});

test('integer points and the linear-programming optimum', () => {
  const r = region(R1, { integer_points: true, objective: '3x + 2y', goal: 'max' });
  assert.ok(r.lattice.some(([x, y]) => x === 2 && y === 4));
  assert.ok(!r.lattice.some(([x, y]) => x === 0 && y === 1), '(0,1) breaks y <= 2x');
  assert.deepStrictEqual([r.best.x, r.best.y, r.best.value], [5, 1, 17]);
  const atCorners = region(R1, { objective: 'x + 2y', goal: 'max' });
  assert.deepStrictEqual([Math.round(atCorners.best.x * 1e9) / 1e9, Math.round(atCorners.best.y * 1e9) / 1e9], [2, 4]);
});

test('strict inequalities exclude their boundary points', () => {
  const r = region([ineq('x > 1', 'x', '>', '1'), ineq('y < 2', 'y', '<', '2'), ineq('y > 0', 'y', '>', '0'), ineq('x < 3', 'x', '<', '3')], { integer_points: true });
  assert.deepStrictEqual(r.lattice, [[2, 1]]);
});

test('curved boundaries work too', () => {
  const r = region([ineq('y >= x^2 - 4x + 4', 'y', '>=', 'x^2 - 4x + 4'), ineq('y <= 4', 'y', '<=', '4')]);
  assert.deepStrictEqual(round(r.vertices), [[0, 4], [4, 4]]);
});
