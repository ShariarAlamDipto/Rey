'use strict';
// Deterministic checks for a figure: every length, angle and bearing read from the diagram is
// recomputed from the figure's coordinates. Right-angle marks and flat faces are checked too.
// These prove the 3D figure matches what Rey READ; whether Rey read the picture correctly is
// shown to the teacher (the "given" list) rather than claimed.

const LENGTH_TOL = 0.01; // 1 % of the given length
const ANGLE_TOL = 0.5;   // degrees
const PLANE_TOL = 0.01;  // 1 % of the figure size

const sub = (a, b) => [a.x - b.x, a.y - b.y, a.z - b.z];
const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
const norm = (u) => Math.hypot(u[0], u[1], u[2]);
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

function angleAt(vertex, p, q) {
  const u = sub(p, vertex); const v = sub(q, vertex);
  const c = dot(u, v) / ((norm(u) * norm(v)) || 1);
  return (Math.acos(Math.min(1, Math.max(-1, c))) * 180) / Math.PI;
}

/** Bearing of `to` from `from`: degrees clockwise from north (+y), ignoring height. */
function bearing(from, to) {
  return ((Math.atan2(to.x - from.x, to.y - from.y) * 180) / Math.PI + 360) % 360;
}

const circularDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const fmtBearing = (n) => (Math.round(n * 10) / 10).toFixed(1).padStart(5, '0');
// Answers are rounded (3 s.f., angles to 1 d.p.), so they get a rounding allowance.
const ANSWER_LENGTH_TOL = 0.006;
const ANSWER_ANGLE_TOL = 0.3;

/** A length, angle (b is the vertex) or bearing (of b from a) measured on the figure. */
function measure(g, P) {
  if (g.kind === 'length') return norm(sub(P.get(g.a), P.get(g.b)));
  if (g.kind === 'angle') return angleAt(P.get(g.b), P.get(g.a), P.get(g.c));
  return bearing(P.get(g.a), P.get(g.b));
}

/**
 * A 3D figure stands on a level floor (every ground point at z = 0) and its masts and heights are
 * upright. Without these an angle of elevation can be "right" while the picture is tilted.
 */
function levelChecks(figure, P, span, unit) {
  const out = [];
  const hasHeight = figure.points.some((p) => Math.abs(p.z) > PLANE_TOL * span);
  // Not listed: the floor is whatever stands at height 0 (an older figure, or the model forgot).
  const ground = figure.ground?.length ? figure.ground : hasHeight ? figure.points.filter((p) => Math.abs(p.z) <= PLANE_TOL * span).map((p) => p.id) : [];
  if (hasHeight && !ground.length) {
    out.push({ ok: false, kind: 'ground', text: 'the floor is level', detail: 'nothing stands on the floor (z = 0): say which points are on the horizontal ground' });
  } else if (ground.length) {
    const off = ground.map((id) => P.get(id)).filter((p) => Math.abs(p.z) > PLANE_TOL * span);
    out.push({ ok: !off.length, kind: 'ground', text: `the floor is level (${ground.join(', ')} at height 0)`,
      detail: off.length ? off.map((p) => `${p.id} is ${round(p.z)}${unit} ${p.z > 0 ? 'above' : 'below'} the floor`).join('; ') : 'all on the horizontal floor' });
  }
  for (const id of figure.vertical || []) {
    const e = figure.edges.find((x) => x.id === id);
    const d = sub(P.get(e.to), P.get(e.from));
    const lean = (Math.acos(Math.min(1, Math.abs(d[2]) / (norm(d) || 1))) * 180) / Math.PI;
    const ok = lean <= ANGLE_TOL;
    out.push({ ok, kind: 'vertical', text: `${id} is vertical`, detail: ok ? 'upright in the model' : `it leans ${round(lean, 1)}° from upright` });
  }
  return out;
}

/**
 * @param {object} figure a sanitized figure
 * @returns {{checks:Array<{ok:boolean, kind:string, text:string, detail:string}>, failed:number, passed:number}}
 */
function checkFigure(figure) {
  const P = new Map(figure.points.map((p) => [p.id, p]));
  const span = Math.max(...['x', 'y', 'z'].map((k) => Math.max(...figure.points.map((p) => p[k])) - Math.min(...figure.points.map((p) => p[k]))), 1e-9);
  const unit = figure.unit ? ` ${figure.unit}` : '';
  const checks = [];
  for (const g of figure.given) {
    if (g.kind === 'length') {
      const actual = norm(sub(P.get(g.a), P.get(g.b)));
      const ok = Math.abs(actual - g.value) <= Math.max(LENGTH_TOL * g.value, 1e-9);
      checks.push({ ok, kind: 'length', text: g.text, detail: ok ? `${g.a}${g.b} = ${round(actual)}${unit} in the model` : `model has ${g.a}${g.b} = ${round(actual)}${unit}, not ${g.value}${unit}` });
    } else if (g.kind === 'angle') {
      const actual = angleAt(P.get(g.b), P.get(g.a), P.get(g.c));
      const ok = Math.abs(actual - g.value) <= ANGLE_TOL;
      checks.push({ ok, kind: 'angle', text: g.text, detail: ok ? `angle ${g.a}${g.b}${g.c} = ${round(actual, 1)}° in the model` : `model has angle ${g.a}${g.b}${g.c} = ${round(actual, 1)}°, not ${g.value}°` });
    } else {
      const actual = bearing(P.get(g.a), P.get(g.b));
      const ok = circularDiff(actual, g.value) <= ANGLE_TOL;
      const fmt = (n) => String(Math.round(n * 10) / 10).padStart(3, '0');
      checks.push({ ok, kind: 'bearing', text: g.text, detail: ok ? `bearing of ${g.b} from ${g.a} = ${fmt(actual)}° in the model` : `model has bearing of ${g.b} from ${g.a} = ${fmt(actual)}°, not ${fmt(g.value)}°` });
    }
  }
  // The figure satisfies every given value, so it IS the question's geometry: measuring the asked
  // quantity on it proves (or disproves) the worked answer, independent of the model's arithmetic.
  for (const g of figure.answers || []) {
    const actual = measure(g, P);
    const ok = g.kind === 'length' ? Math.abs(actual - g.value) <= ANSWER_LENGTH_TOL * actual : circularDiff(actual, g.value) <= ANSWER_ANGLE_TOL;
    const shown = g.kind === 'length' ? `${round(actual, 1)}${unit}` : `${g.kind === 'bearing' ? fmtBearing(actual) : round(actual, 1)}°`;
    checks.push({ ok, kind: 'answer', text: `answer: ${g.text}`, detail: ok ? `the figure measures ${shown}` : `the answer says ${g.value}, but the figure measures ${shown}: recheck the working` });
  }
  for (const a of figure.angles.filter((x) => x.right)) {
    const actual = angleAt(P.get(a.at), P.get(a.from), P.get(a.to));
    const ok = Math.abs(actual - 90) <= ANGLE_TOL;
    checks.push({ ok, kind: 'right angle', text: `right angle at ${a.at} (${a.from}${a.at}${a.to})`, detail: ok ? 'is 90° in the model' : `model has ${round(actual, 1)}°` });
  }
  checks.push(...levelChecks(figure, P, span, unit));
  for (const f of figure.faces) {
    const pts = f.points.map((id) => P.get(id));
    if (pts.length < 4) continue;
    const n = cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]));
    const len = norm(n);
    if (len < 1e-12) { checks.push({ ok: false, kind: 'face', text: `face ${f.id}`, detail: 'its first three points are in a line' }); continue; }
    const off = Math.max(...pts.map((p) => Math.abs(dot(sub(p, pts[0]), n)) / len));
    const ok = off <= PLANE_TOL * span;
    checks.push({ ok, kind: 'face', text: `face ${f.id} is flat`, detail: ok ? 'all its corners lie in one plane' : `a corner is ${round(off)}${unit} off the plane` });
  }
  const failed = checks.filter((c) => !c.ok).length;
  return { checks, failed, passed: checks.length - failed };
}

/** One line for the card and speech, e.g. "6 of 6 measurements match the diagram". */
function checkSummary(report, figure) {
  if (!report.checks.length) return 'No measurements were given on the diagram, so the proportions are illustrative.';
  const base = report.failed
    ? `${report.failed} of ${report.checks.length} checks do not match the diagram`
    : `All ${report.checks.length} measurements and marks match the diagram`;
  const proven = report.checks.filter((c) => c.kind === 'answer' && c.ok).map((c) => c.text.replace(/^answer: /, ''));
  return `${base}${proven.length ? `, and the answer (${proven.join('; ')}) measures true on the figure` : ''}${figure.assumptions.length ? `; ${figure.assumptions.length} assumption${figure.assumptions.length > 1 ? 's' : ''} noted` : ''}.`;
}

module.exports = { checkFigure, checkSummary, bearing, angleAt };
