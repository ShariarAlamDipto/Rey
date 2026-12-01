'use strict';
// Line-by-line checks of the working. The final-answer checks (checks.js) can pass while a line
// in the middle is wrong ("2x = 7" on the way to x = 4), so each line also carries a calculator
// form (`calc`) that Rey tests on its own:
//   - an equation must hold at a solution the part's checks verified (or have no unknowns and be
//     arithmetically true);
//   - a "= …" line must equal the line above for all values of its variables;
//   - an equation with unknowns Rey has not solved for may instead be equivalent to the
//     equation above (both sides moved / scaled by a constant).
// A wrong line is crossed out in red on the student's screen, so Rey fails a line only when it is
// sure. Anything it cannot decide (another root, a rounding it can't see, a domain assumption such
// as x > 0, notation it can't evaluate) is "unchecked", never "failed".
const { parse, evaluateTree, freeNames } = require('./evaluate');

const REL_TOL = 1e-6;
const SAMPLES = Object.freeze([-2.71, -1.37, -0.53, 0.29, 0.83, 1.61, 2.47, 3.19, 4.07]);
const POSITIVE = Object.freeze(SAMPLES.map(Math.abs));
const TRIG = /\b(?:a?(?:sin|cos|tan)|sec|cosec|csc|cot)\s*\(/i;
const NUMBER = /^-?(\d+)(?:\.(\d+))?$/;
const fmt = (n) => String(Number(n.toPrecision(8)));
const figuresOf = (d) => d.replace('.', '').replace(/^0+/, '').length || 1;

/**
 * How two values compare: 'ok', 'fail', or 'unsure' (could be a rounding Rey cannot see).
 * Exact working must agree exactly. Rounded working is allowed the error its rounding implies:
 *   - a side that is a bare number ("AC = 10.1", "= 0.47") stands for anything that rounds to it;
 *   - decimals of 3+ significant figures inside a line ("= 89 + 13.89") are rounded intermediates.
 * Short decimals inside a line (0.5, 0.3) are exact data, so they earn no slack.
 */
function compare(a, b, lhsText, rhsText) {
  const diff = Math.abs(a - b);
  const big = Math.max(Math.abs(a), Math.abs(b));
  let tol = REL_TOL * Math.max(1, big);
  for (const [text, other] of [[lhsText, b], [rhsText, a]]) {
    const m = NUMBER.exec(String(text).trim());
    if (!m) continue;
    if (m[2]) tol = Math.max(tol, 0.5 * 10 ** -m[2].length * 1.0001); // rounded to these decimal places
    else if (/0$/.test(m[1]) && Number(other.toPrecision(figuresOf(m[1].replace(/0+$/, '')))) === Number(m[0])) return 'ok'; // 1230 = 1234.5 to 3 s.f.
    else if (Math.abs(Number(m[0]) - other) < 0.5 && !Number.isInteger(other)) return diff <= tol ? 'ok' : 'unsure'; // perhaps "to the nearest whole number"
  }
  const rounded = (`${lhsText} ${rhsText}`.match(/\d*\.\d+/g) || []).filter((d) => figuresOf(d) >= 3);
  if (rounded.length) tol = Math.max(tol, big * 0.5 * 10 ** (1 - Math.min(...rounded.map(figuresOf))) * 1.0001);
  return diff <= tol ? 'ok' : 'fail';
}

/** "lhs = rhs or lhs = rhs" -> pieces; "= expr" -> continuation; null when not checkable. */
function readLine(calc) {
  const text = String(calc || '').replace(/[≈]/g, '=').trim();
  if (!text || /[<>≤≥≠]|!=/.test(text)) return null; // words and inequalities are not checked
  if (text.startsWith('=')) return { kind: 'continues', expr: text.slice(1).trim() };
  const pieces = text.split(/\s+or\s+|;/i).map((p) => p.split('=').map((s) => s.trim()));
  if (pieces.some((sides) => sides.some((s) => !s))) return null;
  if (pieces.length === 1 && pieces[0].length === 1) return { kind: 'expression', expr: pieces[0][0] };
  if (pieces.some((sides) => sides.length < 2)) return null;
  // "a = b = c" is checked as a = b and b = c.
  return { kind: 'equation', pieces: pieces.map((sides) => sides.slice(1).map((rhs, i) => ({ lhs: sides[i], rhs }))) };
}

/** Values the part's own checks bound, e.g. {x: 4}; one set per check that names values. */
function solutionSets(checks, angles) {
  const sets = [];
  for (const c of checks) {
    if (!c.vars?.length) continue;
    try {
      const out = {};
      for (const { name, value } of c.vars) out[name] = evaluateTree(parse(value), out, angles);
      if (Object.values(out).every(Number.isFinite)) sets.push(out);
    } catch { /* an unreadable check is reported by checks.js */ }
  }
  return sets;
}

/** Trig in a line may be in degrees even if the part's checks said radians (or the reverse): try both. */
function eitherUnit(text, angles, run) {
  const first = run(angles);
  if (first.status !== 'failed' || !TRIG.test(text)) return first;
  const other = run(angles === 'deg' ? 'rad' : 'deg');
  return other.status === 'ok' ? other : first;
}

/** Does lhs = rhs hold at `values`? null when it cannot be evaluated there. */
function holds(eq, values, angles) {
  const a = evaluateTree(parse(eq.lhs), values, angles);
  const b = evaluateTree(parse(eq.rhs), values, angles);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return { verdict: compare(a, b, eq.lhs, eq.rhs), a, b };
}

const namesOf = (exprs) => new Set(exprs.flatMap((e) => [...freeNames(parse(e))]));
const pointAt = (names, i, samples) => Object.fromEntries([...names].map((n, j) => [n, samples[(i + j * 3) % samples.length]]));
const values = (set) => Object.entries(set).map(([k, v]) => `${k} = ${fmt(v)}`).join(', ');

/** f and g agree at the sample points (at least 4 where both are defined)? null if too few. */
function sameEverywhere(f, g, names, texts, samples = SAMPLES) {
  let compared = 0;
  for (let i = 0; i < samples.length; i++) {
    const p = pointAt(names, i, samples); const a = f(p); const b = g(p);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const near = Math.abs(a - b) <= 1e-4 * Math.max(1, Math.abs(a), Math.abs(b)) || compare(a, b, ...texts) === 'ok';
    if (!near) return { ok: false, at: p, a, b };
    compared++;
  }
  return compared >= 4 ? { ok: true } : null;
}

/** lhs1 − rhs1 is a constant (non-zero) multiple of lhs2 − rhs2: the same equation rearranged. */
function equivalent(prev, eq, angles) {
  const names = namesOf([prev.lhs, prev.rhs, eq.lhs, eq.rhs]);
  if (!names.size) return false;
  const diff = (e) => { const l = parse(e.lhs); const r = parse(e.rhs); return (p) => evaluateTree(l, p, angles) - evaluateTree(r, p, angles); };
  const f = diff(prev); const g = diff(eq);
  const ratios = [];
  for (let i = 0; i < SAMPLES.length; i++) {
    const p = pointAt(names, i, SAMPLES); const a = f(p); const b = g(p);
    if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(b) > 1e-9) ratios.push(a / b);
  }
  if (ratios.length < 4) return false;
  return ratios.every((r) => Math.abs(r - ratios[0]) <= 1e-6 * Math.max(1, Math.abs(ratios[0]))) && Math.abs(ratios[0]) > 1e-12;
}

/** "x = 3" (a value for one unknown): in an "or" line it may be a root the checks did not bind. */
const solvedForm = (eq) => /^[A-Za-z][A-Za-z0-9]*$/.test(eq.lhs) && !namesOf([eq.rhs]).size;
/** The checks bound two or more values of this unknown: its roots are known, so a stray one is wrong. */
const allRootsKnown = (name, sets) => new Set(sets.filter((s) => Object.hasOwn(s, name)).map((s) => fmt(s[name]))).size >= 2;

function checkEquation(eq, { sets, prev, angles }) {
  const names = namesOf([eq.lhs, eq.rhs]);
  if (!names.size) {
    const r = holds(eq, {}, angles);
    if (!r) return { status: 'unchecked', detail: 'could not be evaluated' };
    if (r.verdict === 'unsure') return { status: 'unchecked', detail: `${fmt(r.a)} vs ${fmt(r.b)}: perhaps rounded` };
    return r.verdict === 'ok' ? { status: 'ok', detail: `${fmt(r.a)} = ${fmt(r.b)}` } : { status: 'failed', detail: `${fmt(r.a)} ≠ ${fmt(r.b)}` };
  }
  const usable = sets.filter((s) => [...names].every((n) => Object.hasOwn(s, n)));
  const tried = usable.map((s) => ({ s, r: holds(eq, s, angles) })).filter((t) => t.r);
  const hit = tried.find((t) => t.r.verdict === 'ok');
  if (hit) return { status: 'ok', detail: `holds at ${values(hit.s)}` };
  if (tried.some((t) => t.r.verdict === 'unsure')) return { status: 'unchecked', detail: 'agrees up to a rounding Rey cannot see' };
  if (tried.length) {
    const { s, r } = tried[0];
    return { status: 'failed', detail: `does not hold at ${values(s)} (the checked answer): ${fmt(r.a)} ≠ ${fmt(r.b)}`, root: solvedForm(eq) ? eq.lhs : '' };
  }
  if (prev?.kind === 'equation' && equivalent(prev.eq, eq, angles)) return { status: 'ok', detail: 'the same equation as the line above, rearranged' };
  return { status: 'unchecked', detail: 'uses values Rey has not solved for' };
}

function checkContinuation(expr, prev, angles) {
  if (!prev) return { status: 'unchecked', detail: 'nothing above to compare with' };
  const above = prev.kind === 'equation' ? prev.eq.rhs : prev.expr;
  const f = parse(above); const g = parse(expr);
  const at = (t) => (p) => evaluateTree(t, p, angles);
  const names = namesOf([above, expr]);
  if (!names.size) {
    const a = at(f)({}); const b = at(g)({});
    if (!Number.isFinite(a) || !Number.isFinite(b)) return { status: 'unchecked', detail: 'could not be evaluated' };
    const verdict = compare(a, b, above, expr);
    if (verdict === 'unsure') return { status: 'unchecked', detail: `${fmt(a)} vs ${fmt(b)}: perhaps rounded` };
    return verdict === 'ok' ? { status: 'ok', detail: `= ${fmt(b)}` } : { status: 'failed', detail: `the line above is ${fmt(a)}, this line is ${fmt(b)}` };
  }
  const r = sameEverywhere(at(f), at(g), names, [above, expr]);
  if (!r) return { status: 'unchecked', detail: 'too few points where both lines are defined' };
  if (r.ok) return { status: 'ok', detail: 'equal to the line above' };
  // √(x²) = x, ln laws…: right for the positive values a length or a log needs.
  if (sameEverywhere(at(f), at(g), names, [above, expr], POSITIVE)?.ok) return { status: 'unchecked', detail: 'equal to the line above for positive values only' };
  return { status: 'failed', detail: `not equal to the line above (at ${values(r.at)}: ${fmt(r.a)} vs ${fmt(r.b)})` };
}

/** An "x = 2 or x = 3" line: wrong only if no piece agrees (the checks may verify one root). */
function checkPieces(pieces, ctx) {
  const results = pieces.map((chain) => {
    const parts = chain.map((eq) => checkEquation(eq, ctx));
    return parts.find((r) => r.status === 'failed') || parts.find((r) => r.status === 'unchecked') || parts[0];
  });
  if (results.length === 1) return results[0];
  if (results.some((r) => r.status === 'ok')) {
    // "x = 2 or x = 3" where the checks bound only x = 2: the other root may well be right.
    const stray = results.find((r) => r.status === 'failed' && !(r.root && allRootsKnown(r.root, ctx.sets)));
    if (stray) return { status: 'unchecked', detail: `one value checks; the other is not one Rey verified` };
    return results.find((r) => r.status !== 'ok') || results[0];
  }
  return results.find((r) => r.status === 'failed') || results[0];
}

/**
 * @param {{steps:Array<{calc?:string}>, checks:Array<object>}} part
 * @returns {Array<{status:'ok'|'failed'|'unchecked', detail:string}>} one result per step
 */
function checkLines(part) {
  const checks = part.checks || [];
  const angles = checks.some((c) => c.angles === 'deg') ? 'deg' : 'rad';
  const sets = solutionSets(checks, angles);
  let prev = null; // what a "= …" line or a rearranged equation is compared with
  return (part.steps || []).map((step) => {
    let line;
    try { line = readLine(step.calc); } catch { line = null; }
    if (!line) return { status: 'unchecked', detail: step.calc ? 'not a form Rey checks' : 'no calculator form' };
    try {
      if (line.kind === 'continues') {
        const before = prev;
        prev = { kind: 'expression', expr: line.expr };
        return eitherUnit(step.calc, angles, (unit) => checkContinuation(line.expr, before, unit));
      }
      if (line.kind === 'expression') { prev = { kind: 'expression', expr: line.expr }; return { status: 'unchecked', detail: 'the starting expression' }; }
      const before = prev;
      const last = line.pieces[line.pieces.length - 1];
      prev = line.pieces.length === 1 ? { kind: 'equation', eq: last[last.length - 1] } : null; // "x = 2 or x = 3" ends a chain
      return eitherUnit(step.calc, angles, (unit) => checkPieces(line.pieces, { sets: solutionSets(checks, unit).length ? solutionSets(checks, unit) : sets, prev: before, angles: unit }));
    } catch (error) {
      return { status: 'unchecked', detail: `could not be read: ${error.message}` };
    }
  });
}

module.exports = { checkLines, readLine, compare };
