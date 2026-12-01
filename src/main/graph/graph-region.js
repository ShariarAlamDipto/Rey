'use strict';
// Regions defined by inequalities (IGCSE/IAL "shade the region", linear programming), computed
// by Rey. Each inequality arrives twice: as written in the question ("2x + 3y <= 12") and solved
// for y or x ("y <= (12 - 2x)/3"). Rey checks the two agree before drawing anything, because
// flipping the sign when dividing by a negative is the classic mistake. Pure; graph coordinates.

const { parse, evaluateTree } = require('../math/evaluate');

const OPS = Object.freeze(['<', '<=', '>', '>=']);
const STRICT = new Set(['<', '>']);
const COLUMNS = 400;
const MAX_LATTICE = 20000;
const holds = (v, op) => (op === '<' ? v < 0 : op === '<=' ? v <= 1e-9 : op === '>' ? v > 0 : v >= -1e-9);
const flip = (op) => ({ '<': '>=', '<=': '>', '>': '<=', '>=': '<' }[op]);

/** "2x + 3y <= 12" -> {lhs, op, rhs}; accepts ≤ ≥ and =< / => spellings. */
function splitInequality(text) {
  const s = String(text || '').replace(/≤|=</g, '<=').replace(/≥|=>/g, '>=');
  const m = /^(.*?)(<=|>=|<|>)(.*)$/.exec(s);
  if (!m || !m[1].trim() || !m[3].trim() || /[<>]/.test(m[3])) throw new Error(`"${text}" is not a single inequality`);
  return { lhs: m[1], op: m[2], rhs: m[3] };
}

/**
 * Compiles and verifies one constraint.
 * @param {{original:string, solved_for:'y'|'x', op:string, expr:string}} c
 * @param {object} map graph mapping (xMin..yMax)
 */
function compileConstraint(c, map, angles) {
  if (!OPS.includes(c.op)) throw new Error(`unknown inequality sign ${c.op}`);
  const tree = parse(c.expr);
  const f = (x) => evaluateTree(tree, { x }, angles);
  let constant = null;
  if (c.solved_for === 'x') {
    constant = evaluateTree(tree, {}, angles); // x op number: must not depend on anything
    if (!Number.isFinite(constant)) throw new Error(`x ${c.op} ${c.expr} is not a number`);
  } else if (c.solved_for !== 'y') throw new Error('each inequality must be solved for y or x');
  const constraint = { ...c, f, constant, test: (x, y) => holds(c.solved_for === 'x' ? x - constant : y - f(x), c.op) };

  // The rearranged form must say the same as the original, everywhere on the grid.
  const orig = splitInequality(c.original || '');
  const L = parse(orig.lhs); const R = parse(orig.rhs);
  if (STRICT.has(orig.op) !== STRICT.has(c.op)) throw new Error(`"${c.original}" and the rearranged form disagree about the boundary (strict or not)`);
  let compared = 0;
  for (let i = 0; i < 80; i++) {
    const x = map.xMin + (map.xMax - map.xMin) * ((i * 0.6180339887) % 1);
    const y = map.yMin + (map.yMax - map.yMin) * ((i * 0.7548776662 + 0.31) % 1);
    let d; let fx;
    try { d = evaluateTree(L, { x, y }, angles) - evaluateTree(R, { x, y }, angles); fx = c.solved_for === 'x' ? x - constant : y - f(x); } catch (err) { throw new Error(`"${c.original}" could not be read: ${err.message}`); }
    if (!Number.isFinite(d) || !Number.isFinite(fx) || Math.abs(d) < 1e-6 || Math.abs(fx) < 1e-6) continue; // on the boundary
    compared++;
    if (holds(d, orig.op) !== holds(fx, c.op)) {
      throw new Error(`the rearranged form of "${c.original}" (${c.solved_for} ${c.op} ${c.expr}) does not match it, so it was not drawn`);
    }
  }
  if (compared < 20) throw new Error(`"${c.original}" could not be checked on this grid`);
  return constraint;
}

/** Roots of g on [a, b] (sign changes, refined). */
function crossings(g, a, b) {
  const out = []; const n = 800;
  let px = a; let py = g(a);
  for (let i = 1; i <= n; i++) {
    const x = a + ((b - a) * i) / n; const y = g(x);
    if (Number.isFinite(py) && Number.isFinite(y) && py * y < 0) {
      let lo = px; let hi = x; let glo = py;
      for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; const gm = g(mid); if (glo * gm <= 0) hi = mid; else { lo = mid; glo = gm; } }
      out.push((lo + hi) / 2);
    } else if (y === 0) out.push(x);
    px = x; py = y;
  }
  return out;
}

/** x positions to sample: an even spread plus every place a boundary turns a corner. */
function columns(constraints, map) {
  const xs = new Set();
  for (let i = 0; i <= COLUMNS; i++) xs.add(map.xMin + ((map.xMax - map.xMin) * i) / COLUMNS);
  const ys = constraints.filter((c) => c.solved_for === 'y');
  for (const c of constraints) if (c.solved_for === 'x' && c.constant > map.xMin && c.constant < map.xMax) xs.add(c.constant);
  for (let i = 0; i < ys.length; i++) {
    for (const edge of [map.yMin, map.yMax]) crossings((x) => ys[i].f(x) - edge, map.xMin, map.xMax).forEach((x) => xs.add(x));
    for (let j = i + 1; j < ys.length; j++) crossings((x) => ys[i].f(x) - ys[j].f(x), map.xMin, map.xMax).forEach((x) => xs.add(x));
  }
  return [...xs].sort((a, b) => a - b);
}

/** Polygons (graph coordinates) of the part of the grid where every constraint holds. */
function regionPolygons(constraints, map) {
  const polys = []; let upper = []; let lower = [];
  const close = () => { if (upper.length >= 2) polys.push([...upper, ...lower.reverse()]); upper = []; lower = []; };
  for (const x of columns(constraints, map)) {
    let lo = map.yMin; let hi = map.yMax; let ok = true;
    for (const c of constraints) {
      if (c.solved_for === 'x') { if (!holds(x - c.constant, c.op.replace(/^([<>])$/, '$1='))) ok = false; continue; }
      const y = c.f(x);
      if (!Number.isFinite(y)) { ok = false; continue; }
      if (c.op[0] === '>') lo = Math.max(lo, y); else hi = Math.min(hi, y);
    }
    if (ok && hi - lo > 1e-9) { upper.push([x, hi]); lower.push([x, lo]); } else close();
  }
  close();
  return polys;
}

/** Corners of R from boundary intersections that satisfy every constraint (for "find the vertices"). */
function vertices(constraints, map) {
  const out = [];
  const add = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (constraints.every((c) => (c.solved_for === 'x' ? holds(x - c.constant, c.op.replace(/^([<>])$/, '$1=')) : holds(y - c.f(x), c.op.replace(/^([<>])$/, '$1=')))) && !out.some((p) => Math.hypot(p[0] - x, p[1] - y) < 1e-7)) out.push([x, y]);
  };
  for (let i = 0; i < constraints.length; i++) {
    for (let j = i + 1; j < constraints.length; j++) {
      const a = constraints[i]; const b = constraints[j];
      if (a.solved_for === 'x' && b.solved_for === 'x') continue;
      if (a.solved_for === 'x' || b.solved_for === 'x') { const [v, h] = a.solved_for === 'x' ? [a, b] : [b, a]; add(v.constant, h.f(v.constant)); continue; }
      crossings((x) => a.f(x) - b.f(x), map.xMin, map.xMax).forEach((x) => add(x, a.f(x)));
    }
  }
  return out.slice(0, 12);
}

/** Integer points inside R (strict boundaries respected), or null if the grid is too large to list. */
function latticePoints(constraints, map) {
  const xs = [Math.ceil(map.xMin), Math.floor(map.xMax)]; const ys = [Math.ceil(map.yMin), Math.floor(map.yMax)];
  if ((xs[1] - xs[0] + 1) * (ys[1] - ys[0] + 1) > MAX_LATTICE) return null;
  const out = [];
  for (let x = xs[0]; x <= xs[1]; x++) for (let y = ys[0]; y <= ys[1]; y++) if (constraints.every((c) => c.test(x, y))) out.push([x, y]);
  return out;
}

/**
 * @param {{inequalities:Array, shade:'wanted'|'unwanted', integer_points:boolean, objective:string, goal:'max'|'min'|'none', label:string}} item
 * @returns {{constraints:Array, wanted:Array, unwanted:Array<Array>, vertices:Array, lattice:Array|null, best:object|null}}
 */
function computeRegion(item, map, angles) {
  if (!item.inequalities.length) throw new Error('no inequalities given');
  const constraints = item.inequalities.map((c) => compileConstraint(c, map, angles));
  const wanted = regionPolygons(constraints, map);
  const unwanted = constraints.map((c) => regionPolygons([{ ...c, op: flip(c.op) }], map));
  const corners = vertices(constraints, map);
  const lattice = item.integer_points || (item.objective && item.goal !== 'none') ? latticePoints(constraints, map) : null;
  let best = null;
  if (item.objective && item.goal !== 'none') {
    const P = parse(item.objective);
    const candidates = item.integer_points ? (lattice || []) : corners;
    for (const [x, y] of candidates) {
      const v = evaluateTree(P, { x, y }, angles);
      if (Number.isFinite(v) && (!best || (item.goal === 'max' ? v > best.value + 1e-12 : v < best.value - 1e-12))) best = { x, y, value: v };
    }
  }
  return { constraints, wanted, unwanted, vertices: corners, lattice, best };
}

module.exports = { computeRegion, splitInequality, compileConstraint, STRICT };
