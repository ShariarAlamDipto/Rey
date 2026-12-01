'use strict';
// Rey's own calculator for checking answers. A small expression parser (never eval): numbers,
// variables, + - * / ^ ! with implicit multiplication ("2x", "3(x+1)", "(x+1)(x-2)"), and a fixed
// list of functions. Model-written expressions are untrusted, so sizes are capped and unknown
// names are errors, not guesses. Matrices: [[1,2],[3,4]], with det(), inv(), transpose(), identity(n).
const M = require('./matrix');

const MAX_EXPR = 400;
const MAX_NODES = 600;

const FUNCTIONS = Object.freeze({
  sin: 1, cos: 1, tan: 1, asin: 1, acos: 1, atan: 1, arcsin: 1, arccos: 1, arctan: 1, sec: 1, cosec: 1, csc: 1, cot: 1,
  sinh: 1, cosh: 1, tanh: 1, sqrt: 1, cbrt: 1, abs: 1, ln: 1, log: [1, 2], exp: 1, floor: 1, ceil: 1, round: [1, 2],
  fact: 1, ncr: 2, npr: 2, min: [2, 2], max: [2, 2],
  normcdf: [1, 3], invnorm: [1, 3], binompdf: 3, binomcdf: 3, poissonpdf: 2, poissoncdf: 2,
  det: 1, inv: 1, transpose: 1, identity: 1,
});
const CONSTANTS = Object.freeze({ pi: Math.PI, e: Math.E });

function tokenize(src) {
  const s = String(src).replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/π/g, 'pi').replace(/√/g, 'sqrt').replace(/²/g, '^2').replace(/³/g, '^3');
  if (s.length > MAX_EXPR) throw new Error('expression too long');
  const tokens = [];
  for (let i = 0; i < s.length;) {
    const rest = s.slice(i);
    let m;
    if (/^\s/.test(rest)) { i++; continue; }
    if ((m = /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i.exec(rest))) { tokens.push({ k: 'num', v: Number(m[0]) }); i += m[0].length; continue; }
    if ((m = /^[A-Za-z][A-Za-z0-9]*/.exec(rest))) { tokens.push({ k: 'name', v: m[0] }); i += m[0].length; continue; }
    if ('+-*/^(),![]'.includes(s[i])) { tokens.push({ k: 'op', v: s[i] }); i++; continue; }
    throw new Error(`unexpected "${s[i]}"`);
  }
  return tokens;
}

/** Parses to a tree: {num}|{name}|{op,a,b}|{neg,a}|{fn,args}|{fact,a}. */
function parse(src) {
  const tokens = tokenize(src);
  let pos = 0; let nodes = 0;
  const node = (n) => { if (++nodes > MAX_NODES) throw new Error('expression too complex'); return n; };
  const peek = () => tokens[pos];
  const isOp = (v) => peek()?.k === 'op' && peek().v === v;
  const expect = (v) => { if (!isOp(v)) throw new Error(`expected "${v}"`); pos++; };

  function expression() {
    let left = term();
    while (isOp('+') || isOp('-')) { const op = tokens[pos++].v; left = node({ op, a: left, b: term() }); }
    return left;
  }
  // Implicit multiplication starts wherever a factor can start: a number, a name or "(".
  const startsFactor = () => { const t = peek(); return t && (t.k === 'num' || t.k === 'name' || (t.k === 'op' && (t.v === '(' || t.v === '['))); };
  function term() {
    let left = unary();
    for (;;) {
      if (isOp('*') || isOp('/')) { const op = tokens[pos++].v; left = node({ op, a: left, b: unary() }); } else if (startsFactor()) left = node({ op: '*', a: left, b: power() });
      else break;
    }
    return left;
  }
  function unary() {
    if (isOp('-')) { pos++; return node({ neg: unary() }); }
    if (isOp('+')) { pos++; return unary(); }
    return power();
  }
  function power() {
    const base = postfix();
    if (isOp('^')) { pos++; return node({ op: '^', a: base, b: unary() }); } // right-associative, -x binds inside
    return base;
  }
  function postfix() {
    let a = primary();
    while (isOp('!')) { pos++; a = node({ fact: a }); }
    return a;
  }
  function primary() {
    const t = tokens[pos++];
    if (!t) throw new Error('unexpected end');
    if (t.k === 'num') return node({ num: t.v });
    if (t.k === 'op' && t.v === '(') { const e = expression(); expect(')'); return e; }
    if (t.k === 'op' && t.v === '[') return matrixLiteral();
    if (t.k === 'name') {
      const lower = t.v.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(FUNCTIONS, lower) && isOp('(')) {
        pos++;
        const args = [expression()];
        while (isOp(',')) { pos++; args.push(expression()); }
        expect(')');
        const arity = FUNCTIONS[lower];
        const [lo, hi] = Array.isArray(arity) ? arity : [arity, arity];
        if (args.length < lo || args.length > hi) throw new Error(`${lower} takes ${lo === hi ? lo : `${lo}-${hi}`} argument(s)`);
        return node({ fn: lower, args });
      }
      // A function name used without brackets ("sin x") applies to the next factor.
      if (Object.prototype.hasOwnProperty.call(FUNCTIONS, lower) && FUNCTIONS[lower] === 1) return node({ fn: lower, args: [power()] });
      return node({ name: t.v });
    }
    throw new Error(`unexpected "${t.v}"`);
  }

  // [[a, b], [c, d]] (rows of a matrix) or [a, b] (one row).
  function matrixLiteral() {
    const row = () => { const r = [expression()]; while (isOp(',')) { pos++; r.push(expression()); } return r; };
    if (!isOp('[')) { const r = row(); expect(']'); return node({ mat: [r] }); }
    const rows = [];
    do { if (rows.length) pos++; expect('['); rows.push(row()); expect(']'); } while (isOp(','));
    expect(']');
    return node({ mat: rows });
  }

  const tree = expression();
  if (pos < tokens.length) throw new Error(`unexpected "${tokens[pos].v}"`);
  return tree;
}

const factorial = (n) => {
  if (!Number.isInteger(n) || n < 0 || n > 170) return NaN;
  let r = 1; for (let i = 2; i <= n; i++) r *= i; return r;
};
const MAX_N = 10000; // loops below are O(n): a huge n from a model must not stall the app
const nCr = (n, r) => {
  if (!Number.isInteger(n) || !Number.isInteger(r) || r < 0 || n < 0 || r > n || n > MAX_N) return NaN;
  let out = 1; for (let i = 1; i <= Math.min(r, n - r); i++) out = (out * (n - Math.min(r, n - r) + i)) / i;
  return Math.round(out);
};
// erf: W. J. Cody-style rational approximation via the complementary function (abs error < 1.2e-7).
function erfc(x) {
  const z = Math.abs(x); const t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806
    + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}
const normcdf = (x, mu = 0, sigma = 1) => (sigma > 0 ? 0.5 * erfc(-(x - mu) / (sigma * Math.SQRT2)) : NaN);
function invnorm(p, mu = 0, sigma = 1) {
  if (!(p > 0 && p < 1) || !(sigma > 0)) return NaN;
  let lo = -40; let hi = 40;
  for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (normcdf(mid) < p) lo = mid; else hi = mid; }
  return mu + sigma * (lo + hi) / 2;
}
// Binomial terms are built in log space: nCr(1100, 550) alone overflows a double, which made
// binompdf/binomcdf return NaN for ordinary large n (and binomcdf was O(n·k)).
const validBinom = (n, p) => Number.isInteger(n) && n >= 0 && n <= MAX_N && p >= 0 && p <= 1;
const lnNCr = (n, r) => { const m = Math.min(r, n - r); let s = 0; for (let i = 1; i <= m; i++) s += Math.log((n - m + i) / i); return s; };
const binompdf = (n, p, k) => {
  if (!validBinom(n, p) || !Number.isInteger(k)) return NaN;
  if (k < 0 || k > n) return 0;
  if (p === 0 || p === 1) return k === (p === 0 ? 0 : n) ? 1 : 0;
  return Math.exp(lnNCr(n, k) + k * Math.log(p) + (n - k) * Math.log1p(-p));
};
const binomcdf = (n, p, k) => {
  if (!validBinom(n, p) || Number.isNaN(k)) return NaN; // k = ±Infinity is a valid bound
  const top = Math.min(Math.floor(k), n);
  if (top < 0) return 0;
  if (top === n) return 1;
  if (p === 0 || p === 1) return p === 0 ? 1 : 0;
  // ln P(X=i+1) = ln P(X=i) + ln((n-i)/(i+1)) + ln(p/(1-p)): one O(k) pass, no huge intermediates.
  const step = Math.log(p) - Math.log1p(-p);
  let ln = n * Math.log1p(-p); let s = 0;
  for (let i = 0; i <= top; i++) { s += Math.exp(ln); ln += Math.log((n - i) / (i + 1)) + step; }
  return Math.min(1, s);
};
const poissonpdf = (l, k) => (Number.isInteger(k) && k >= 0 && l > 0 ? Math.exp(-l + k * Math.log(l) - Math.log(factorial(k) || Infinity)) : (Number.isInteger(k) ? 0 : NaN));
const poissoncdf = (l, k) => { let s = 0; for (let i = 0; i <= Math.min(Math.floor(k), 170); i++) s += poissonpdf(l, i); return s; };

function scalar(v) {
  if (M.isMatrix(v)) throw new Error('expected a number, got a matrix');
  return v;
}

function matrixOp(op, a, b) {
  if (op === '+') return M.add(a, b);
  if (op === '-') return M.add(a, b, -1);
  if (op === '*') return M.multiply(a, b);
  if (op === '/') { if (M.isMatrix(b)) throw new Error('divide by a matrix: multiply by its inverse instead'); return M.multiply(a, 1 / b); }
  if (op === '^') { if (!M.isMatrix(a) || M.isMatrix(b)) throw new Error('only a matrix to a whole-number power'); return M.power(a, b); }
  throw new Error(`unknown operation ${op}`);
}

function evaluateTree(t, vars, angles) {
  const rad = (x) => (angles === 'deg' ? (x * Math.PI) / 180 : x);
  const fromRad = (x) => (angles === 'deg' ? (x * 180) / Math.PI : x);
  const ev = (n) => evaluateTree(n, vars, angles);
  if (t.num !== undefined) return t.num;
  if (t.name !== undefined) {
    if (Object.prototype.hasOwnProperty.call(vars, t.name)) return vars[t.name];
    const c = t.name.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(CONSTANTS, c) && !Object.prototype.hasOwnProperty.call(vars, c)) return CONSTANTS[c];
    throw new Error(`unknown name "${t.name}"`);
  }
  if (t.mat) return M.matrix(t.mat.map((row) => row.map((e) => scalar(ev(e)))));
  if (t.neg) { const v = ev(t.neg); return M.isMatrix(v) ? M.multiply(-1, v) : -v; }
  if (t.fact) return factorial(scalar(ev(t.fact)));
  if (t.op) {
    const a = ev(t.a); const b = ev(t.b);
    if (M.isMatrix(a) || M.isMatrix(b)) return matrixOp(t.op, a, b);
    if (t.op === '+') return a + b;
    if (t.op === '-') return a - b;
    if (t.op === '*') return a * b;
    if (t.op === '/') return a / b;
    // Real odd roots of negatives, e.g. (-8)^(1/3) = -2.
    if (t.op === '^') return a < 0 && !Number.isInteger(b) && Number.isInteger(1 / b) && (1 / b) % 2 !== 0 ? -((-a) ** b) : a ** b;
  }
  const values = t.args.map(ev);
  switch (t.fn) {
    case 'det': return M.det(values[0]);
    case 'inv': return M.inverse(values[0]);
    case 'transpose': return M.transpose(values[0]);
    case 'identity': return M.identity(scalar(values[0]));
    default: break;
  }
  const x = values.map(scalar);
  switch (t.fn) {
    case 'sin': return Math.sin(rad(x[0]));
    case 'cos': return Math.cos(rad(x[0]));
    case 'tan': return Math.tan(rad(x[0]));
    case 'sec': return 1 / Math.cos(rad(x[0]));
    case 'cosec': case 'csc': return 1 / Math.sin(rad(x[0]));
    case 'cot': return 1 / Math.tan(rad(x[0]));
    case 'asin': case 'arcsin': return fromRad(Math.asin(x[0]));
    case 'acos': case 'arccos': return fromRad(Math.acos(x[0]));
    case 'atan': case 'arctan': return fromRad(Math.atan(x[0]));
    case 'sinh': return Math.sinh(x[0]);
    case 'cosh': return Math.cosh(x[0]);
    case 'tanh': return Math.tanh(x[0]);
    case 'sqrt': return Math.sqrt(x[0]);
    case 'cbrt': return Math.cbrt(x[0]);
    case 'abs': return Math.abs(x[0]);
    case 'ln': return Math.log(x[0]);
    case 'log': return x.length === 2 ? Math.log(x[0]) / Math.log(x[1]) : Math.log10(x[0]);
    case 'exp': return Math.exp(x[0]);
    case 'floor': return Math.floor(x[0]);
    case 'ceil': return Math.ceil(x[0]);
    case 'round': return x.length === 2 ? Math.round(x[0] * 10 ** x[1]) / 10 ** x[1] : Math.round(x[0]);
    case 'fact': return factorial(x[0]);
    case 'ncr': return nCr(x[0], x[1]);
    case 'npr': return nCr(x[0], x[1]) * factorial(x[1]);
    case 'min': return Math.min(x[0], x[1]);
    case 'max': return Math.max(x[0], x[1]);
    case 'normcdf': return normcdf(x[0], x[1] ?? 0, x[2] ?? 1);
    case 'invnorm': return invnorm(x[0], x[1] ?? 0, x[2] ?? 1);
    case 'binompdf': return binompdf(x[0], x[1], x[2]);
    case 'binomcdf': return binomcdf(x[0], x[1], x[2]);
    case 'poissonpdf': return poissonpdf(x[0], x[1]);
    case 'poissoncdf': return poissoncdf(x[0], x[1]);
    default: throw new Error(`unknown function "${t.fn}"`);
  }
}

/** Names an expression needs from outside (its variables). */
function freeNames(tree, out = new Set()) {
  if (tree.name !== undefined && !Object.prototype.hasOwnProperty.call(CONSTANTS, tree.name.toLowerCase())) out.add(tree.name);
  for (const k of ['a', 'b', 'neg', 'fact']) if (tree[k]) freeNames(tree[k], out);
  for (const a of tree.args || []) freeNames(a, out);
  for (const row of tree.mat || []) for (const e of row) freeNames(e, out);
  return out;
}

/**
 * @param {string} expr
 * @param {Record<string, number>} [vars]
 * @param {{angles?: 'deg'|'rad'}} [opts]
 * @returns {number}
 */
function evaluate(expr, vars = {}, { angles = 'rad' } = {}) {
  return evaluateTree(parse(expr), vars, angles);
}

module.exports = { evaluate, parse, evaluateTree, freeNames, normcdf, invnorm, nCr, factorial, FUNCTIONS };
