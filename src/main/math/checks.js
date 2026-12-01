'use strict';
// Independent answer checks. The model states WHAT to check; Rey's own calculator decides
// whether it holds. A check that cannot be read fails: a check is never assumed to pass.

const { parse, evaluateTree, freeNames } = require('./evaluate');
const { nearlyEqual, show } = require('./matrix');
const { checkLines } = require('./line-checks');

const CHECK_KINDS = Object.freeze(['equals', 'rounds_to', 'identity', 'derivative', 'antiderivative']);
const REL_TOL = 1e-6;
const SAMPLES = Object.freeze([-2.71, -1.37, -0.53, 0.29, 0.83, 1.61, 2.47, 3.19, 4.07]);

const close = (a, b, tol = REL_TOL) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const fmt = (n) => (Number.isFinite(n) ? String(Number(n.toPrecision(10))) : String(n));

/** Rounds to decimal places or significant figures, as an exam would. */
function roundTo(value, places, mode) {
  if (mode === 'dp') return Number(value.toFixed(Math.min(12, Math.max(0, places))));
  if (mode === 'sf') return value === 0 ? 0 : Number(value.toPrecision(Math.min(15, Math.max(1, places))));
  return value;
}

function bindVars(vars, angles) {
  const out = {};
  for (const { name, value } of vars) out[name] = evaluateTree(parse(value), out, angles);
  return out;
}

function sampleCompare(f, g, names, given, angles, label) {
  const free = [...names].filter((n) => !Object.prototype.hasOwnProperty.call(given, n));
  let compared = 0;
  for (let i = 0; i < SAMPLES.length; i++) {
    const point = { ...given };
    free.forEach((n, j) => { point[n] = SAMPLES[(i + j * 3) % SAMPLES.length]; });
    const a = f(point); const b = g(point);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    if (!close(a, b, 1e-4)) return { ok: false, detail: `${label} differ at ${free.map((n) => `${n}=${point[n]}`).join(', ') || 'the given values'}: ${fmt(a)} vs ${fmt(b)}` };
    compared++;
  }
  return compared >= 4 ? { ok: true, detail: `agree at ${compared} test points` } : { ok: false, detail: 'too few points where both sides are defined' };
}

/**
 * @param {{kind:string, lhs:string, rhs:string, vars:Array<{name:string,value:string}>, answer:string,
 *   places:number, rounding:'dp'|'sf'|'none', variable:string, angles:'deg'|'rad'}} check
 * @returns {{ok:boolean, detail:string}}
 */
function runCheck(check) {
  try {
    const angles = check.angles === 'deg' ? 'deg' : 'rad';
    const given = bindVars(check.vars || [], angles);
    const lhs = parse(check.lhs);
    const at = (tree) => (point) => evaluateTree(tree, point, angles);

    if (check.kind === 'equals') {
      const a = at(lhs)(given); const b = at(parse(check.rhs))(given);
      // Numbers or matrices (entry by entry).
      return nearlyEqual(a, b, REL_TOL) ? { ok: true, detail: `both sides = ${show(a)}` } : { ok: false, detail: `${show(a)} ≠ ${show(b)}` };
    }
    if (check.kind === 'rounds_to') {
      const value = at(lhs)(given);
      const stated = Number(String(check.answer).replace(/[,\s]/g, ''));
      if (!Number.isFinite(value)) return { ok: false, detail: `the exact value is not a number (${fmt(value)})` };
      if (!Number.isFinite(stated)) return { ok: false, detail: `the stated answer "${check.answer}" is not a number` };
      const rounded = roundTo(value, check.places, check.rounding);
      const how = check.rounding === 'none' ? '' : ` to ${check.places} ${check.rounding === 'dp' ? 'd.p.' : 's.f.'}`;
      return close(rounded, stated, 1e-12) ? { ok: true, detail: `${fmt(value)} rounds${how} to ${check.answer}` }
        : { ok: false, detail: `${fmt(value)} rounds${how} to ${fmt(rounded)}, not ${check.answer}` };
    }
    const rhs = parse(check.rhs);
    const names = new Set([...freeNames(lhs), ...freeNames(rhs)]);
    if (check.kind === 'identity') return sampleCompare(at(lhs), at(rhs), names, given, angles, 'the two sides');

    const v = String(check.variable || '').trim();
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(v)) return { ok: false, detail: 'no variable named for the calculus check' };
    names.add(v);
    // Central difference of `of` with respect to v.
    const slope = (of) => (point) => {
      const h = 1e-5 * Math.max(1, Math.abs(point[v]));
      return (of({ ...point, [v]: point[v] + h }) - of({ ...point, [v]: point[v] - h })) / (2 * h);
    };
    if (check.kind === 'derivative') return sampleCompare(slope(at(lhs)), at(rhs), names, given, angles, 'the derivative and the stated answer');
    if (check.kind === 'antiderivative') return sampleCompare(slope(at(lhs)), at(rhs), names, given, angles, 'the derivative of the answer and the integrand');
    return { ok: false, detail: `unknown check kind "${check.kind}"` };
  } catch (err) {
    return { ok: false, detail: `could not be read: ${err.message}` };
  }
}

/** Runs every check in a solution. A part with no checks is unverified, not passed. */
function checkSolution(solution) {
  const parts = solution.parts.map((part) => {
    const results = part.checks.map((c) => ({ what: c.what, kind: c.kind, ...runCheck(c) }));
    const lines = checkLines(part); // one result per line of working
    return { label: part.label, results, passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, unverified: results.length === 0,
      lines, linesFailed: lines.filter((l) => l.status === 'failed').length, linesChecked: lines.filter((l) => l.status === 'ok').length };
  });
  return {
    parts,
    linesFailed: parts.reduce((n, p) => n + p.linesFailed, 0),
    failed: parts.reduce((n, p) => n + p.failed, 0),
    passed: parts.reduce((n, p) => n + p.passed, 0),
    unverified: parts.filter((p) => p.unverified).length,
  };
}

/** One-line problems for a repair request. */
function problemsOf(report) {
  const out = [];
  for (const p of report.parts) {
    if (p.unverified) out.push(`Part ${p.label || '(only)'}: no checks were given, so the answer is unverified.`);
    for (const r of p.results) if (!r.ok) out.push(`Part ${p.label || '(only)'}: check "${r.what}" (${r.kind}) FAILED: ${r.detail}`);
    p.lines.forEach((l, i) => { if (l.status === 'failed') out.push(`Part ${p.label || '(only)'}: line ${i + 1} of the working is wrong: ${l.detail}. Fix that line and every line after it.`); });
  }
  return out;
}

module.exports = { runCheck, checkSolution, problemsOf, roundTo, CHECK_KINDS };
