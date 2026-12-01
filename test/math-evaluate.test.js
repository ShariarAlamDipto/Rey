'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { evaluate, parse, freeNames } = require('../src/main/math/evaluate');

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);

test('arithmetic follows the usual order of operations', () => {
  assert.strictEqual(evaluate('2+3*4'), 14);
  assert.strictEqual(evaluate('2^3^2'), 512); // right-associative
  assert.strictEqual(evaluate('-3^2'), -9);
  assert.strictEqual(evaluate('(1+2)*(3+4)'), 21);
  assert.strictEqual(evaluate('10/4'), 2.5);
  assert.strictEqual(evaluate('5!'), 120);
});

test('implicit multiplication and variables', () => {
  assert.strictEqual(evaluate('2x^2 - 5x - 3', { x: 3 }), 0);
  assert.strictEqual(evaluate('(x+1)(x-1)', { x: 4 }), 15);
  assert.strictEqual(evaluate('3(2+1)'), 9);
  assert.deepStrictEqual([...freeNames(parse('a x^2 + b x + pi'))].sort(), ['a', 'b', 'x']);
});

test('trigonometry in degrees and radians', () => {
  near(evaluate('sin(30)', {}, { angles: 'deg' }), 0.5);
  near(evaluate('acos(0.5)', {}, { angles: 'deg' }), 60);
  near(evaluate('sin(pi/6)'), 0.5);
  near(evaluate('tan x', { x: Math.PI / 4 }), 1);
});

test('logs, roots, combinatorics', () => {
  near(evaluate('log(1000)'), 3);
  near(evaluate('log(8, 2)'), 3);
  near(evaluate('ln(e^2)'), 2);
  near(evaluate('sqrt(2)^2'), 2);
  near(evaluate('(-8)^(1/3)'), -2);
  assert.strictEqual(evaluate('nCr(10, 3)'), 120);
  assert.strictEqual(evaluate('nPr(5, 2)'), 20);
});

test('statistics distributions match tables', () => {
  near(evaluate('normcdf(1.96)'), 0.9750, 1e-4);
  near(evaluate('normcdf(55, 50, 5)'), 0.8413, 1e-4);
  near(evaluate('invnorm(0.95)'), 1.6449, 1e-4);
  near(evaluate('binompdf(10, 0.3, 2)'), 0.2335, 1e-4);
  near(evaluate('binomcdf(10, 0.3, 2)'), 0.3828, 1e-4);
  near(evaluate('poissonpdf(4, 2)'), 0.1465, 1e-4);
  near(evaluate('poissoncdf(4, 2)'), 0.2381, 1e-4);
});

test('untrusted input is rejected, never executed', () => {
  assert.throws(() => evaluate('process.exit(1)'), /unexpected/);
  assert.throws(() => evaluate('constructor'), /unknown name/);
  assert.throws(() => evaluate('x+1'), /unknown name "x"/);
  assert.throws(() => evaluate('1'.repeat(500)), /too long/);
  assert.throws(() => evaluate('sin(1,2)'), /argument/);
  assert.throws(() => evaluate('2+'), /unexpected end/);
  const started = Date.now();
  assert.ok(Number.isNaN(evaluate('binomcdf(1e9, 0.5, 1e9) + nCr(1e9, 5e8)')));
  assert.ok(Date.now() - started < 100, 'huge n must not stall');
});

test('matrices: literals, products, determinant, inverse, powers', () => {
  const show = (v) => v.a.map((r) => r.map((x) => Math.round(x * 1e9) / 1e9));
  assert.deepStrictEqual(show(evaluate('[[1,2],[3,4]] * [[0,1],[1,0]]')), [[2, 1], [4, 3]]);
  assert.strictEqual(evaluate('det([[3,1],[4,2]])'), 2);
  assert.deepStrictEqual(show(evaluate('inv([[3,1],[4,2]])')), [[1, -0.5], [-2, 1.5]]);
  assert.deepStrictEqual(show(evaluate('[[0,-1],[1,0]]^2')), [[-1, 0], [0, -1]]);
  assert.deepStrictEqual(show(evaluate('[[0,-1],[1,0]]^-1')), [[0, 1], [-1, 0]]);
  assert.deepStrictEqual(show(evaluate('2[[1,0],[0,1]] - identity(2)')), [[1, 0], [0, 1]]);
  assert.deepStrictEqual(show(evaluate('[[1,2],[3,4]] * [[5],[6]]')), [[17], [39]]);
  assert.deepStrictEqual(show(evaluate('transpose([1,2,3])')), [[1], [2], [3]]);
  assert.deepStrictEqual(show(evaluate('[[a,1],[0,a]]', { a: 2 })), [[2, 1], [0, 2]]);
});

test('matrix mistakes are clear errors', () => {
  assert.throws(() => evaluate('[[1,2],[3,4]] * [[1,2,3]]'), /cannot multiply a 2x2 by a 1x3/);
  assert.throws(() => evaluate('inv([[1,2],[2,4]])'), /singular/);
  assert.throws(() => evaluate('[[1,2],[3]]'), /same length/);
  assert.throws(() => evaluate('sin([[1]])'), /expected a number/);
  assert.throws(() => evaluate('[[1,2],[3,4]] + 1'), /cannot add a number and a matrix/);
});
