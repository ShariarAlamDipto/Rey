'use strict';
// Drawing on a graph that is on the user's screen. The model only READS the graph (where two
// labelled values sit on each axis, in screenshot pixels) and says WHAT to draw in graph
// coordinates (y = x^2 - 3x, the tangent at x = 2, a region, a shape and its image under a
// matrix…). Rey computes every point itself and maps it to the screen, so the drawing is as
// exact as the axis reading. The item format is shared with diagrams in worked solutions.

const ITEM_KINDS = Object.freeze(['curve', 'line', 'vline', 'hline', 'tangent', 'point', 'reading', 'intersections', 'region', 'polygon', 'transform']);
const COLORS = Object.freeze(['red', 'blue', 'green', 'purple']);
const INEQUALITY_OPS = Object.freeze(['<', '<=', '>', '>=']);
const LIMITS = Object.freeze({ items: 16, beats: 8, show: 8, expr: 300, label: 40, say: 300, notes: 4, inequalities: 8, points: 12 });

const TICK = (axis) => ({
  type: 'object', additionalProperties: false, required: ['value', 'px'],
  properties: {
    value: { type: 'number', description: `A labelled ${axis}-axis value.` },
    px: { type: 'number', description: `Screenshot pixel ${axis === 'x' ? 'x' : 'y'} of that value's gridline/tick.` },
  },
});

const ITEM_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false,
  required: ['id', 'kind', 'expr', 'expr2', 'x', 'y', 'from', 'to', 'label', 'color', 'dashed', 'inequalities', 'shade', 'integer_points', 'objective', 'goal', 'points', 'of', 'matrix'],
  properties: {
    id: { type: 'string', description: 'Short id, used in beats.show and by transform.of.' },
    kind: { type: 'string', enum: [...ITEM_KINDS], description: 'curve/line: y = expr over [from, to]. vline: x = x. hline: y = y. tangent: to y = expr at x. point: a cross at (x, y). reading: from the axis to y = expr and across, at x (or, if x is null, where expr = y). intersections: where expr = expr2 (expr2 "0" for roots). region: the region given by inequalities. polygon: a shape through points. transform: the image of polygon "of" under matrix.' },
    expr: { type: 'string', description: 'Calculator expression in x (not LaTeX), e.g. "x^2 - 3x + 1", "2x + 1", "12/x"; "" when unused.' },
    expr2: { type: 'string', description: 'intersections only: the other side; "" when unused.' },
    x: { type: ['number', 'null'] },
    y: { type: ['number', 'null'] },
    from: { type: ['number', 'null'], description: 'Smallest x to draw (null = the left of the axis).' },
    to: { type: ['number', 'null'], description: 'Largest x to draw (null = the right of the axis).' },
    label: { type: 'string', description: 'Short label, e.g. "y = 2x + 1", "R", "A"; "" for none. Rey labels readings and intersections itself.' },
    color: { type: 'string', enum: [...COLORS] },
    dashed: { type: 'boolean' },
    inequalities: {
      type: 'array', description: 'region only (else []): every inequality, as written AND solved for y (or x for vertical boundaries).',
      items: { type: 'object', additionalProperties: false, required: ['original', 'solved_for', 'op', 'expr'], properties: {
        original: { type: 'string', description: 'As in the question, in calculator syntax with x and y, e.g. "2x + 3y <= 12".' },
        solved_for: { type: 'string', enum: ['y', 'x'] },
        op: { type: 'string', enum: [...INEQUALITY_OPS], description: 'After rearranging (dividing by a negative flips it).' },
        expr: { type: 'string', description: 'The other side in x (or a number for solved_for x), e.g. "(12 - 2x)/3".' },
      } },
    },
    shade: { type: 'string', enum: ['wanted', 'unwanted', 'none'], description: 'region: shade the UNWANTED side of each line (when the question says "shade the unwanted region", typical for Cambridge) or the WANTED region R (when it says "shade the region R"); none for other kinds.' },
    integer_points: { type: 'boolean', description: 'region: mark the points with integer coordinates in R.' },
    objective: { type: 'string', description: 'region: expression in x and y to maximise/minimise (e.g. "3x + 2y"), else "".' },
    goal: { type: 'string', enum: ['max', 'min', 'none'] },
    points: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'polygon: vertices [[x, y], ...] in order; else [].' },
    of: { type: 'string', description: 'transform: the id of the polygon to transform; else "".' },
    matrix: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'transform: the 2x2 matrix [[a, b], [c, d]]; else [].' },
  },
});

const GRAPH_JSON_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['found', 'axes', 'angles', 'items', 'beats', 'notes'],
  properties: {
    found: { type: 'boolean', description: 'false if no graph or grid with readable axis labels is visible.' },
    axes: {
      type: 'object', additionalProperties: false, required: ['x1', 'x2', 'y1', 'y2', 'plot'],
      properties: {
        x1: TICK('x'), x2: TICK('x'), y1: TICK('y'), y2: TICK('y'),
        plot: { type: 'object', additionalProperties: false, required: ['left', 'top', 'right', 'bottom'], description: 'Screenshot pixel edges of the grid area.',
          properties: { left: { type: 'number' }, top: { type: 'number' }, right: { type: 'number' }, bottom: { type: 'number' } } },
      },
    },
    angles: { type: 'string', enum: ['deg', 'rad'], description: 'Unit of x for trig graphs (deg when the x-axis is in degrees, e.g. 0 to 360).' },
    items: { type: 'array', items: ITEM_SCHEMA },
    beats: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['say', 'show'],
        properties: {
          say: { type: 'string', description: 'One short spoken sentence. Do not state numbers you read off: Rey says the computed values.' },
          show: { type: 'array', items: { type: 'string' }, description: 'Ids of items drawn while this line is spoken.' },
        },
      },
    },
    notes: { type: 'array', items: { type: 'string' }, description: 'Assumptions, e.g. "the y-axis labels were partly hidden".' },
  },
});

const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e7 ? v : null);

function sanitizeTick(t) {
  const value = num(t?.value); const px = num(t?.px);
  return value === null || px === null ? null : { value, px };
}

const pair = (p) => (Array.isArray(p) && p.length === 2 && num(p[0]) !== null && num(p[1]) !== null ? Object.freeze([p[0], p[1]]) : null);

/** Shared by on-screen graphs and solution diagrams. Returns frozen items with unique ids. */
function sanitizeItems(raw) {
  const ids = new Set();
  return (Array.isArray(raw) ? raw : []).slice(0, LIMITS.items).map((it) => {
    if (!it || !ITEM_KINDS.includes(it.kind)) return null;
    let id = str(it.id, 24) || `i${ids.size + 1}`;
    while (ids.has(id)) id += '_';
    ids.add(id);
    const matrix = Array.isArray(it.matrix) && it.matrix.length === 2 && it.matrix.every((r) => pair(r)) ? Object.freeze(it.matrix.map(pair)) : Object.freeze([]);
    return Object.freeze({
      id, kind: it.kind, expr: str(it.expr, LIMITS.expr), expr2: str(it.expr2, LIMITS.expr),
      x: num(it.x), y: num(it.y), from: num(it.from), to: num(it.to),
      label: str(it.label, LIMITS.label), color: COLORS.includes(it.color) ? it.color : 'red', dashed: it.dashed === true,
      inequalities: Object.freeze((Array.isArray(it.inequalities) ? it.inequalities : []).slice(0, LIMITS.inequalities)
        .filter((c) => c && ['x', 'y'].includes(c.solved_for) && INEQUALITY_OPS.includes(c.op))
        .map((c) => Object.freeze({ original: str(c.original, LIMITS.expr), solved_for: c.solved_for, op: c.op, expr: str(c.expr, LIMITS.expr) }))),
      shade: ['wanted', 'unwanted'].includes(it.shade) ? it.shade : 'none',
      integer_points: it.integer_points === true,
      objective: str(it.objective, LIMITS.expr),
      goal: ['max', 'min'].includes(it.goal) ? it.goal : 'none',
      points: Object.freeze((Array.isArray(it.points) ? it.points : []).slice(0, LIMITS.points).map(pair).filter(Boolean)),
      of: str(it.of, 24),
      matrix,
    });
  }).filter(Boolean);
}

/** Spoken lines that only reference real item ids. */
function sanitizeBeats(raw, items) {
  const ids = new Set(items.map((i) => i.id));
  return (Array.isArray(raw) ? raw : []).slice(0, LIMITS.beats).map((b) => Object.freeze({
    say: str(b?.say, LIMITS.say),
    show: Object.freeze((Array.isArray(b?.show) ? b.show : []).slice(0, LIMITS.show).map((s) => str(s, 24)).filter((s) => ids.has(s))),
  })).filter((b) => b.say || b.show.length);
}

const sanitizeNotes = (raw) => Object.freeze((Array.isArray(raw) ? raw : []).slice(0, LIMITS.notes).map((s) => str(s, 200)).filter(Boolean));

/**
 * @param {unknown} raw
 * @returns {{ok:true, graph:object} | {ok:false, error:string, notFound?:boolean}}
 */
function sanitizeGraph(raw) {
  let v = raw;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return { ok: false, error: 'not JSON' }; } }
  if (!v || typeof v !== 'object') return { ok: false, error: 'not an object' };
  if (v.found === false) return { ok: false, notFound: true, error: 'no readable graph on the screen' };
  const a = v.axes || {};
  const axes = { x1: sanitizeTick(a.x1), x2: sanitizeTick(a.x2), y1: sanitizeTick(a.y1), y2: sanitizeTick(a.y2) };
  const p = a.plot || {};
  const plot = { left: num(p.left), top: num(p.top), right: num(p.right), bottom: num(p.bottom) };
  if (Object.values(axes).some((t) => !t) || Object.values(plot).some((n) => n === null)) return { ok: false, error: 'the axes were not read' };
  const items = sanitizeItems(v.items);
  if (!items.length) return { ok: false, error: 'nothing to draw' };
  return {
    ok: true,
    graph: Object.freeze({
      axes: Object.freeze({ ...axes, plot: Object.freeze(plot) }),
      angles: v.angles === 'deg' ? 'deg' : 'rad',
      items: Object.freeze(items),
      beats: Object.freeze(sanitizeBeats(v.beats, items)),
      notes: sanitizeNotes(v.notes),
    }),
  };
}

/** How to fill region, polygon and transform items (shared by the graph and maths prompts). */
const ITEM_GUIDE = [
  '- region: the region satisfying inequalities. List EVERY inequality twice: "original" exactly as in the question',
  '  (calculator syntax, x and y, e.g. "2x + 3y <= 12") and solved for y (op and expr, e.g. "<=" and "(12 - 2x)/3"),',
  '  or for x for vertical lines (original "x >= 1": solved_for x, op ">=", expr "1"). Dividing by a negative FLIPS',
  '  the sign; Rey checks your rearrangement against the original and refuses a wrong one. Keep < or <= as written',
  '  (Rey draws dashed lines for < and >, solid for <= and >=). shade: "unwanted" when the question says to shade the',
  '  unwanted region (usual for Cambridge 0580), "wanted" when it says "show by shading the region R" (usual for',
  '  Edexcel); label "R" unless the question names it. integer_points: true when asked for points with integer',
  '  coordinates. objective + goal for linear programming ("find the maximum value of 3x + 2y").',
  '- polygon: a shape through points [[x, y], ...] in order (e.g. triangle A); label it as the question does.',
  '- transform: the image of a polygon (of = its id) under a 2x2 matrix [[a, b], [c, d]]; label it (e.g. "B").',
  '  Rey computes the image, names the transformation and its effect on area, and says them.',
  '- Every item has every field: use [] / "" / null / false / "none" for the fields its kind does not use.',
].join('\n');

module.exports = { ITEM_GUIDE, GRAPH_JSON_SCHEMA, ITEM_SCHEMA, sanitizeGraph, sanitizeItems, sanitizeBeats, sanitizeNotes, ITEM_KINDS };
