'use strict';
// "Figure" visuals: maths/physics diagrams rebuilt as exact 3D figures (cuboids, pyramids,
// prisms, 3D trigonometry, bearings, angles of elevation). The model returns DATA only:
// labelled points, edges, faces, angle marks and the measurements it read from the diagram.
// Trusted code validates it here, checks it (figure-check.js) and renders it.
// Coordinates: x = east/right, y = north/into the page, z = up, in the diagram's own units.

const LIMITS = Object.freeze({ points: 40, edges: 80, faces: 24, angles: 16, norths: 8, given: 24, answers: 4, explanation: 6, solution: 10, notes: 4, coord: 1e5 });
const EDGE_STYLES = Object.freeze(['solid', 'dashed', 'construction']);
const GIVEN_KINDS = Object.freeze(['length', 'angle', 'bearing']);
const ID_RE = /^[A-Za-z0-9_'’]{1,16}$/;
const FACE_COLORS = Object.freeze(['#60a5fa', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#f87171']);

const str = (description) => ({ type: 'string', description });
/** A quantity Rey can measure on the figure: a length, an angle or a bearing between named points. */
const measureSchema = (text) => ({ type: 'array', items: { type: 'object', additionalProperties: false, required: ['kind', 'a', 'b', 'c', 'value', 'text'], properties: {
  kind: { type: 'string', enum: [...GIVEN_KINDS] },
  a: str('length: one end; angle: point on one arm; bearing: FROM this point.'),
  b: str('length: other end; angle: the VERTEX; bearing: TO this point.'),
  c: str('angle: point on the other arm; otherwise "".'),
  value: { type: 'number', description: 'Length in the diagram unit, or degrees.' },
  text: str(text) } } });
const FIGURE_JSON_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['is_figure', 'title', 'unit', 'points', 'edges', 'faces', 'angles', 'norths', 'ground', 'vertical', 'given', 'asked', 'answers', 'explanation', 'solution', 'assumptions', 'unreadable'],
  properties: {
    is_figure: { type: 'boolean', description: 'true if the image shows a geometric figure (solid, plane figure, 3D trigonometry, bearings, elevation) that points/edges/faces can represent.' },
    title: str('Short name, e.g. "Cuboid ABCDEFGH" or "Bearings of A, B and C".'),
    unit: str('Length unit printed on the diagram (cm, m, km...) or "" if none.'),
    points: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'x', 'y', 'z'], properties: {
      id: str('The label used on the diagram (A, B, P, M...).'), x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } } } },
    edges: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'from', 'to', 'style', 'label'], properties: {
      id: str('Unique id, e.g. "AB".'), from: str('Point id.'), to: str('Point id.'),
      style: { type: 'string', enum: [...EDGE_STYLES], description: 'solid = visible edge; dashed = hidden edge; construction = a line drawn for the question (diagonal, height, line of sight).' },
      label: str('Text printed next to this line on the diagram (e.g. "8 cm"), else "".') } } },
    faces: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'points'], properties: {
      id: str('Unique id, e.g. "ABCD".'), points: { type: 'array', items: { type: 'string' }, description: 'Point ids around the face, in order.' } } } },
    angles: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'at', 'from', 'to', 'label', 'right'], properties: {
      id: str('Unique id.'), at: str('Vertex point id.'), from: str('Point id on one arm.'), to: str('Point id on the other arm.'),
      label: str('Angle label shown, e.g. "θ", "35°", "x".'), right: { type: 'boolean', description: 'true if marked as a right angle.' } } } },
    norths: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['at'], properties: { at: str('Point id where a North line is drawn.') } } },
    ground: { type: 'array', items: { type: 'string' }, description: 'Ids of the points on the horizontal ground / floor (z = 0). Required whenever anything has a height.' },
    vertical: { type: 'array', items: { type: 'string' }, description: 'Ids of edges that are vertical (a mast, tower, pole, the height of a pyramid or a cuboid edge).' },
    given: measureSchema('Exactly as written on the diagram or in the question, e.g. "AB = 8 cm", "bearing 065°".'),
    asked: str('What the question asks for, in one line, or "".'),
    answers: measureSchema('Your final answer as it would be written, e.g. "bearing of Y from X = 083.9°", "AF = 17.1 cm".'),
    explanation: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['say', 'focus'], properties: {
      say: str('One spoken sentence.'), focus: { type: 'array', items: { type: 'string' }, description: 'Ids of points/edges/faces/angles to highlight while saying it.' } } } },
    solution: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['working', 'marks', 'focus'], properties: {
      working: str('One written line of working as in a mark scheme, e.g. "tan 10° = 45 / AY ⇒ AY = 255.2 m".'),
      marks: str('The marks this line earns, e.g. "M1", "M1 A1", "B1", or "".'),
      focus: { type: 'array', items: { type: 'string' }, description: 'Ids of the triangle (face), edges or angles this line uses.' } } } },
    assumptions: { type: 'array', items: { type: 'string' }, description: 'Anything not given that you had to choose (e.g. "height not shown; drawn as 4 cm").' },
    unreadable: { type: 'array', items: { type: 'string' }, description: 'Text or parts of the diagram you could not read with confidence.' },
  },
});

const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const clean = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u001F<>]/g, '').trim().slice(0, max) : '');
/** Mark-scheme marks (M method, A accuracy, B independent): "m1a1" -> "M1 A1"; anything else is dropped. */
const cleanMarks = (s) => (typeof s === 'string' ? (s.toUpperCase().match(/[MAB]\d/g) || []).slice(0, 6).join(' ') : '');
const cleanList = (list, max, len) => (Array.isArray(list) ? list.map((s) => clean(s, len)).filter(Boolean).slice(0, max) : []);

/**
 * Validates a model figure. Any broken reference, duplicate id or bad number rejects it whole.
 * @returns {{ok:true, figure:object} | {ok:false, error:string}}
 */
function sanitizeFigure(raw) {
  let v = raw;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return { ok: false, error: 'not JSON' }; } }
  if (!v || typeof v !== 'object') return { ok: false, error: 'empty reply' };
  if (v.is_figure !== true) return { ok: false, error: 'not a figure', notFigure: true };
  const ids = new Set();
  const take = (id, what) => {
    const s = typeof id === 'string' ? id.trim() : '';
    if (!ID_RE.test(s)) throw new Error(`bad ${what} id "${s.slice(0, 20)}"`); // rejected, never silently altered
    if (ids.has(s)) throw new Error(`duplicate id "${s}"`);
    ids.add(s);
    return s;
  };
  try {
    const arr = (x, max, what) => {
      if (!Array.isArray(x)) throw new Error(`${what} missing`);
      if (x.length > max) throw new Error(`too many ${what} (${x.length} > ${max})`);
      return x;
    };
    const points = arr(v.points, LIMITS.points, 'points').map((p) => {
      if (![p.x, p.y, p.z].every((n) => isNum(n) && Math.abs(n) <= LIMITS.coord)) throw new Error(`point ${p.id} has bad coordinates`);
      return { id: take(p.id, 'point'), x: p.x, y: p.y, z: p.z };
    });
    if (points.length < 2) throw new Error('a figure needs at least two points');
    const P = new Set(points.map((p) => p.id));
    const at = new Map(points.map((p) => [p.id, p]));
    const ref = (id, what) => { const s = clean(id, 16); if (!P.has(s)) throw new Error(`${what} refers to unknown point "${s}"`); return s; };
    const edges = arr(v.edges, LIMITS.edges, 'edges').map((e) => {
      const from = ref(e.from, 'edge'); const to = ref(e.to, 'edge');
      const p = at.get(from); const q = at.get(to);
      if (from === to || Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) === 0) throw new Error(`edge ${from}${to} has no length`);
      return { id: take(e.id || `${from}${to}`, 'edge'), from, to, style: EDGE_STYLES.includes(e.style) ? e.style : 'solid', label: clean(e.label, 24) };
    });
    const faces = arr(v.faces, LIMITS.faces, 'faces').map((f, i) => {
      const pts = arr(f.points, 12, 'face points').map((id) => ref(id, 'face'));
      if (pts.length < 3 || new Set(pts).size !== pts.length) throw new Error(`face ${f.id} needs 3+ distinct points`);
      return { id: take(f.id, 'face'), points: pts, color: FACE_COLORS[i % FACE_COLORS.length] };
    });
    const angles = arr(v.angles, LIMITS.angles, 'angles').map((a) => {
      const at = ref(a.at, 'angle'); const from = ref(a.from, 'angle'); const to = ref(a.to, 'angle');
      if (new Set([at, from, to]).size !== 3) throw new Error(`angle ${a.id} needs three different points`);
      // An angle is often named like its triangle (angle XAY in face XAY): rename it rather than reject the figure.
      const raw = typeof a.id === 'string' ? a.id.trim() : '';
      return { id: take(ids.has(raw) ? `ang_${raw}`.slice(0, 16) : raw, 'angle'), at, from, to, label: clean(a.label, 12), right: a.right === true };
    });
    const edgeIds = new Set(edges.map((e) => e.id));
    const ground = [...new Set(arr(v.ground ?? [], LIMITS.points, 'ground points').map((id) => ref(id, 'ground')))];
    const vertical = [...new Set(arr(v.vertical ?? [], LIMITS.edges, 'vertical edges').map((id) => {
      const s = clean(id, 16);
      if (!edgeIds.has(s)) throw new Error(`vertical refers to unknown edge "${s}"`);
      return s;
    }))];
    const measure = (what) => (g) => {
      if (!GIVEN_KINDS.includes(g.kind) || !isNum(g.value)) throw new Error(`bad ${what} value`);
      const a = ref(g.a, what); const b = ref(g.b, what);
      const c = g.kind === 'angle' ? ref(g.c, `${what} angle`) : '';
      if (g.kind !== 'length' && (g.value < 0 || g.value > 360)) throw new Error(`${what} ${g.kind} ${g.value}° is out of range`);
      if (g.kind === 'length' && g.value <= 0) throw new Error(`${what} length must be positive`);
      return { kind: g.kind, a, b, c, value: g.value, text: clean(g.text, 60) || `${g.kind} ${a}${b}${c}` };
    };
    const given = arr(v.given, LIMITS.given, 'given values').map(measure('given'));
    const answers = arr(v.answers ?? [], LIMITS.answers, 'answers').map(measure('answer'));
    // A bearing is measured from North, so every point a bearing is taken FROM gets a North line,
    // whether or not the model drew one (it often forgot the one the question asks about).
    const askedFrom = [...clean(v.asked, 200).matchAll(/bearing of \w+ from (\w+)/gi)].map((m) => m[1]).filter((id) => P.has(id));
    const northAt = [...arr(v.norths, LIMITS.norths, 'north lines').map((n) => ref(n.at, 'north line')),
      ...[...given, ...answers].filter((g) => g.kind === 'bearing').map((g) => g.a), ...askedFrom];
    const norths = [...new Set(northAt)].slice(0, LIMITS.norths).map((at) => ({ id: take(`N_${at}`.slice(0, 16), 'north'), at }));
    const explanation = (Array.isArray(v.explanation) ? v.explanation : []).slice(0, LIMITS.explanation)
      .map((s) => ({ say: clean(s.say, 300), focus: (Array.isArray(s.focus) ? s.focus : []).map((id) => clean(id, 16)).filter((id) => ids.has(id)).slice(0, 8) }))
      .filter((s) => s.say);
    const solution = (Array.isArray(v.solution) ? v.solution : []).slice(0, LIMITS.solution)
      .map((s) => ({ working: clean(s?.working, 200), marks: cleanMarks(s?.marks), focus: (Array.isArray(s?.focus) ? s.focus : []).map((id) => clean(id, 16)).filter((id) => ids.has(id)).slice(0, 8) }))
      .filter((s) => s.working);
    return { ok: true, figure: Object.freeze({
      title: clean(v.title, 80) || 'Figure', unit: clean(v.unit, 8), points, edges, faces, angles, norths, ground, vertical, given,
      asked: clean(v.asked, 200), answers, explanation, solution, assumptions: cleanList(v.assumptions, LIMITS.notes, 240), unreadable: cleanList(v.unreadable, LIMITS.notes, 160),
    }) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/** Compact JSON of a figure for follow-up edits ("now draw the diagonal AG"). */
function summarizeFigure(f) {
  const r = (n) => Math.round(n * 1000) / 1000;
  return JSON.stringify({
    unit: f.unit, points: f.points.map((p) => [p.id, r(p.x), r(p.y), r(p.z)]), edges: f.edges.map((e) => [e.id, e.from, e.to, e.style, e.label]),
    faces: f.faces.map((x) => [x.id, x.points]), angles: f.angles.map((a) => [a.id, a.at, a.from, a.to, a.label, a.right]),
    norths: f.norths.map((n) => n.at), ground: f.ground, vertical: f.vertical, given: f.given.map((g) => g.text), answers: f.answers.map((g) => g.text),
  });
}

module.exports = { FIGURE_JSON_SCHEMA, sanitizeFigure, summarizeFigure, LIMITS, EDGE_STYLES };
