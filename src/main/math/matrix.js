'use strict';
// Small immutable matrices for Rey's calculator: + − × by scalars and matrices, integer powers,
// determinant, inverse, transpose. Sizes are capped; every operation checks its dimensions.

const MAX_DIM = 6;
const EPS = 1e-12;

const isMatrix = (v) => Boolean(v && v.isMatrix === true);

function matrix(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_DIM) throw new Error('a matrix needs 1-6 rows');
  const cols = rows[0].length;
  if (!cols || cols > MAX_DIM || rows.some((r) => r.length !== cols)) throw new Error('matrix rows must have the same length (1-6)');
  if (rows.some((r) => r.some((x) => typeof x !== 'number'))) throw new Error('matrix entries must be numbers');
  return Object.freeze({ isMatrix: true, r: rows.length, c: cols, a: Object.freeze(rows.map((row) => Object.freeze([...row]))) });
}

const map = (m, f) => matrix(m.a.map((row, i) => row.map((x, j) => f(x, i, j))));
const identity = (n) => {
  if (!Number.isInteger(n) || n < 1 || n > MAX_DIM) throw new Error('identity size must be 1-6');
  return matrix(Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => (i === j ? 1 : 0))));
};

function sameShape(a, b, what) {
  if (a.r !== b.r || a.c !== b.c) throw new Error(`cannot ${what} a ${a.r}x${a.c} and a ${b.r}x${b.c} matrix`);
}

function add(a, b, sign = 1) {
  if (!isMatrix(a) || !isMatrix(b)) throw new Error('cannot add a number and a matrix');
  sameShape(a, b, sign > 0 ? 'add' : 'subtract');
  return map(a, (x, i, j) => x + sign * b.a[i][j]);
}

function multiply(a, b) {
  if (!isMatrix(a) && !isMatrix(b)) return a * b;
  if (!isMatrix(a)) return map(b, (x) => a * x);
  if (!isMatrix(b)) return map(a, (x) => x * b);
  if (a.c !== b.r) throw new Error(`cannot multiply a ${a.r}x${a.c} by a ${b.r}x${b.c} matrix`);
  return matrix(Array.from({ length: a.r }, (_, i) => Array.from({ length: b.c }, (__, j) => {
    let s = 0; for (let k = 0; k < a.c; k++) s += a.a[i][k] * b.a[k][j]; return s;
  })));
}

function det(m) {
  if (!isMatrix(m) || m.r !== m.c) throw new Error('det needs a square matrix');
  const a = m.a.map((row) => [...row]);
  let d = 1;
  for (let col = 0; col < m.r; col++) {
    let pivot = col;
    for (let i = col + 1; i < m.r; i++) if (Math.abs(a[i][col]) > Math.abs(a[pivot][col])) pivot = i;
    if (Math.abs(a[pivot][col]) < EPS) return 0;
    if (pivot !== col) { [a[pivot], a[col]] = [a[col], a[pivot]]; d = -d; }
    d *= a[col][col];
    for (let i = col + 1; i < m.r; i++) {
      const f = a[i][col] / a[col][col];
      for (let k = col; k < m.r; k++) a[i][k] -= f * a[col][k];
    }
  }
  return d;
}

function inverse(m) {
  if (!isMatrix(m) || m.r !== m.c) throw new Error('inv needs a square matrix');
  const n = m.r;
  if (Math.abs(det(m)) < EPS) throw new Error('the matrix is singular (determinant 0), so it has no inverse');
  const a = m.a.map((row, i) => [...row, ...identity(n).a[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let i = col + 1; i < n; i++) if (Math.abs(a[i][col]) > Math.abs(a[pivot][col])) pivot = i;
    [a[pivot], a[col]] = [a[col], a[pivot]];
    const p = a[col][col];
    for (let k = 0; k < 2 * n; k++) a[col][k] /= p;
    for (let i = 0; i < n; i++) {
      if (i === col) continue;
      const f = a[i][col];
      for (let k = 0; k < 2 * n; k++) a[i][k] -= f * a[col][k];
    }
  }
  return matrix(a.map((row) => row.slice(n)));
}

const transpose = (m) => {
  if (!isMatrix(m)) throw new Error('transpose needs a matrix');
  return matrix(Array.from({ length: m.c }, (_, j) => Array.from({ length: m.r }, (__, i) => m.a[i][j])));
};

function power(m, n) {
  if (!Number.isInteger(n) || Math.abs(n) > 64) throw new Error('a matrix power must be a whole number up to 64');
  if (m.r !== m.c) throw new Error('only a square matrix has powers');
  let base = n < 0 ? inverse(m) : m;
  let out = identity(m.r);
  for (let k = Math.abs(n); k > 0; k >>= 1) { if (k & 1) out = multiply(out, base); base = multiply(base, base); }
  return out;
}

/** Equal within a relative tolerance (numbers or same-shaped matrices). */
function nearlyEqual(a, b, tol) {
  const close = (x, y) => Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) <= tol * Math.max(1, Math.abs(x), Math.abs(y));
  if (isMatrix(a) !== isMatrix(b)) return false;
  if (!isMatrix(a)) return close(a, b);
  return a.r === b.r && a.c === b.c && a.a.every((row, i) => row.every((x, j) => close(x, b.a[i][j])));
}

const show = (v) => (isMatrix(v) ? `[${v.a.map((row) => `[${row.map((x) => Number(x.toPrecision(8))).join(', ')}]`).join(', ')}]` : String(Number(v.toPrecision(10))));

module.exports = { matrix, isMatrix, identity, add, multiply, det, inverse, transpose, power, nearlyEqual, show };
