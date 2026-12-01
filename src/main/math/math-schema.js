'use strict';
// Worked maths solution: the JSON shape the model must return, and a strict sanitiser.
// Maths in strings is a LaTeX subset between $...$ (rendered by renderer/common/math-tex.js).

const { CHECK_KINDS } = require('./checks');
const { ITEM_SCHEMA, sanitizeItems } = require('../graph/graph-schema');

const DIAGRAM_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false,
  required: ['show', 'x_min', 'x_max', 'y_min', 'y_max', 'angles', 'items', 'caption'],
  description: 'A graph-paper diagram Rey draws exactly from these items (curves, regions, shapes and their matrix images).',
  properties: {
    show: { type: 'boolean', description: 'true to draw a diagram; false otherwise (then the rest is ignored).' },
    x_min: { type: 'number' }, x_max: { type: 'number' }, y_min: { type: 'number' }, y_max: { type: 'number' },
    angles: { type: 'string', enum: ['deg', 'rad'] },
    items: { type: 'array', items: ITEM_SCHEMA },
    caption: { type: 'string', description: 'One short line, e.g. "Triangle A and its image B under M".' },
  },
});

const LIMITS = Object.freeze({ calc: 300, parts: 8, steps: 14, checks: 6, vars: 8, tips: 4, beats: 5, notes: 4, working: 400, reason: 160, answer: 300, expr: 400, text: 600 });
const MARK_TOKEN = /^(?:d?M|A|B|E|SC|DM)\d(?:ft|\*)?$/i;
const MARK_QUALIFIERS = new Set(['cao', 'cso', 'oe', 'awrt', 'isw', 'ft', 'dep', 'sc']);

const CHECK_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'what', 'lhs', 'rhs', 'vars', 'answer', 'places', 'rounding', 'variable', 'angles'],
  properties: {
    kind: { type: 'string', enum: [...CHECK_KINDS], description: 'equals: lhs=rhs after substituting vars. rounds_to: exact lhs rounds to answer. identity: lhs and rhs equal for all values of their variables. derivative: d/d(variable) of lhs = rhs. antiderivative: d/d(variable) of lhs = rhs (the integrand).' },
    what: { type: 'string', description: 'What this verifies, e.g. "x = 3 satisfies the equation".' },
    lhs: { type: 'string', description: 'Calculator expression (see the rules), never LaTeX.' },
    rhs: { type: 'string', description: 'Calculator expression; "" for rounds_to.' },
    vars: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'value'], properties: { name: { type: 'string' }, value: { type: 'string', description: 'Exact calculator expression for the value.' } } } },
    answer: { type: 'string', description: 'rounds_to: the final answer exactly as written (digits only, no units). Else "".' },
    places: { type: 'integer', description: 'rounds_to: number of d.p. or s.f. Else 0.' },
    rounding: { type: 'string', enum: ['dp', 'sf', 'none'] },
    variable: { type: 'string', description: 'derivative/antiderivative: the variable. Else "".' },
    angles: { type: 'string', enum: ['deg', 'rad'], description: 'Unit for trig functions in this check.' },
  },
});

const MATH_JSON_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['is_math', 'readable', 'board', 'topic', 'question', 'parts', 'diagram', 'tips', 'beats', 'assumptions', 'unreadable', 'write_at'],
  properties: {
    is_math: { type: 'boolean', description: 'false if the request is not a maths problem to solve.' },
    readable: { type: 'boolean', description: 'false if the question cannot be read reliably (then ask; do not guess).' },
    board: { type: 'string', description: 'Syllabus whose mark scheme you followed, e.g. "Cambridge IGCSE 0580 (Extended)", "Pearson Edexcel IAL P3", or "General".' },
    topic: { type: 'string' },
    question: { type: 'string', description: 'The question as you read it, maths in $...$.' },
    parts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['label', 'steps', 'answer', 'say_answer', 'checks'],
        properties: {
          label: { type: 'string', description: 'e.g. "(a)", "(b)(ii)"; "" for a single-part question.' },
          steps: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['working', 'reason', 'marks', 'calc'], properties: {
            working: { type: 'string', description: 'One line of working as a candidate writes it, maths in $...$.' },
            calc: { type: 'string', description: 'The same line in calculator syntax so Rey can check it: "2x + 3 = 11", "x = 2 or x = 3", "= 6x(x + 1)" for a line continuing the expression above; "" for words, inequalities or lines Rey cannot evaluate.' },
            reason: { type: 'string', description: 'Short why/method note, plain text with optional $...$.' },
            marks: { type: 'string', description: 'Marks this line earns, e.g. "M1", "A1", "B1", "dM1", "A1ft", "M1 A1"; "" for none.' },
          } } },
          answer: { type: 'string', description: 'Final answer in the required form and accuracy, with units, maths in $...$.' },
          say_answer: { type: 'string', description: 'The final answer as it would be spoken.' },
          checks: { type: 'array', items: CHECK_SCHEMA },
        },
      },
    },
    diagram: DIAGRAM_SCHEMA,
    tips: { type: 'array', items: { type: 'string' }, description: 'Up to 4 examiner notes: common errors, accuracy, what loses marks.' },
    beats: { type: 'array', items: { type: 'string' }, description: '2-5 short spoken lines walking through the method and the answer. No LaTeX.' },
    assumptions: { type: 'array', items: { type: 'string' } },
    unreadable: { type: 'array', items: { type: 'string' } },
    write_at: { type: 'object', additionalProperties: false, required: ['x', 'y'], description: 'Where handwritten working should start if it is written on the screen: the top-left of a blank area beside or below the question, as fractions (0-1) of the image. x = -1 when there is no image or no blank space.',
      properties: { x: { type: 'number' }, y: { type: 'number' } } },
  },
});

const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max) : '');
const list = (v, n, max) => (Array.isArray(v) ? v.map((s) => str(s, max)).filter(Boolean).slice(0, n) : []);

/** "m1a1" -> "M1 A1", "dm1" -> "dM1", "a1 cao" -> "A1 cao"; anything else is dropped. */
function normalizeMarks(raw) {
  // Split run-together marks ("m1a1") only where a new mark starts, so "A1ft" stays whole.
  const tokens = String(raw || '').replace(/(\d)(?=(?:d?m|a|b|e|sc)\d)/gi, '$1 ').split(/[\s,;+]+/).filter(Boolean);
  const out = [];
  for (const t of tokens) {
    if (MARK_TOKEN.test(t)) {
      const m = /^(d?)(M|A|B|E|SC|DM)(\d)(ft|\*)?$/i.exec(t);
      const lead = m[2].toUpperCase() === 'DM' ? 'dM' : `${m[1] ? 'd' : ''}${m[2].toUpperCase()}`;
      out.push(`${lead}${m[3]}${(m[4] || '').toLowerCase()}`);
    } else if (MARK_QUALIFIERS.has(t.toLowerCase())) out.push(t.toLowerCase());
  }
  return out.slice(0, 6).join(' ');
}

function sanitizeCheck(c) {
  if (!c || typeof c !== 'object' || !CHECK_KINDS.includes(c.kind)) return null;
  const vars = (Array.isArray(c.vars) ? c.vars : []).slice(0, LIMITS.vars)
    .map((v) => ({ name: str(v?.name, 24), value: str(v?.value, LIMITS.expr) }))
    .filter((v) => /^[A-Za-z][A-Za-z0-9]*$/.test(v.name) && v.value);
  return Object.freeze({
    kind: c.kind,
    what: str(c.what, 160) || c.kind,
    lhs: str(c.lhs, LIMITS.expr),
    rhs: str(c.rhs, LIMITS.expr),
    vars,
    answer: str(c.answer, 40),
    places: Number.isInteger(c.places) ? Math.min(12, Math.max(0, c.places)) : 0,
    rounding: ['dp', 'sf'].includes(c.rounding) ? c.rounding : 'none',
    variable: str(c.variable, 24),
    angles: c.angles === 'deg' ? 'deg' : 'rad',
  });
}

/**
 * @param {unknown} raw model output (object or JSON string)
 * @returns {{ok:true, solution:object} | {ok:false, error:string, notMath?:boolean}}
 */
function sanitizeSolution(raw) {
  let v = raw;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return { ok: false, error: 'not JSON' }; } }
  if (!v || typeof v !== 'object') return { ok: false, error: 'not an object' };
  if (v.is_math === false) return { ok: false, notMath: true, error: 'not a maths problem' };
  const parts = (Array.isArray(v.parts) ? v.parts : []).slice(0, LIMITS.parts).map((p) => Object.freeze({
    label: str(p?.label, 24),
    steps: Object.freeze((Array.isArray(p?.steps) ? p.steps : []).slice(0, LIMITS.steps)
      .map((s) => Object.freeze({ working: str(s?.working, LIMITS.working), reason: str(s?.reason, LIMITS.reason), marks: normalizeMarks(s?.marks), calc: str(s?.calc, LIMITS.calc) }))
      .filter((s) => s.working || s.reason)),
    answer: str(p?.answer, LIMITS.answer),
    sayAnswer: str(p?.say_answer, LIMITS.answer),
    checks: Object.freeze((Array.isArray(p?.checks) ? p.checks : []).slice(0, LIMITS.checks).map(sanitizeCheck).filter(Boolean)),
  })).filter((p) => p.answer || p.steps.length);
  const readable = v.readable !== false;
  if (readable && !parts.length) return { ok: false, error: 'no worked parts' };
  return {
    ok: true,
    solution: Object.freeze({
      readable,
      board: str(v.board, 80) || 'General',
      topic: str(v.topic, 80),
      question: str(v.question, LIMITS.text),
      parts: Object.freeze(parts),
      diagram: sanitizeDiagram(v.diagram),
      tips: Object.freeze(list(v.tips, LIMITS.tips, 240)),
      beats: Object.freeze(list(v.beats, LIMITS.beats, 300)),
      assumptions: Object.freeze(list(v.assumptions, LIMITS.notes, 240)),
      unreadable: Object.freeze(list(v.unreadable, LIMITS.notes, 160)),
      boardAt: boardAt(v.write_at),
    }),
  };
}

/** Start of on-screen working as image fractions, or null (then Rey finds free space itself). */
function boardAt(p) {
  const ok = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 0.95;
  return p && ok(p.x) && ok(p.y) ? Object.freeze({ x: p.x, y: p.y }) : null;
}

const finite = (n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e4;

/** The diagram spec, or null when there is none to draw. */
function sanitizeDiagram(d) {
  if (!d || d.show !== true || ![d.x_min, d.x_max, d.y_min, d.y_max].every(finite) || d.x_max <= d.x_min || d.y_max <= d.y_min) return null;
  const items = sanitizeItems(d.items);
  if (!items.length) return null;
  return Object.freeze({ x_min: d.x_min, x_max: d.x_max, y_min: d.y_min, y_max: d.y_max, angles: d.angles === 'deg' ? 'deg' : 'rad', items: Object.freeze(items), caption: str(d.caption, 120) });
}

const plain = (s) => String(s || '').replace(/\$([^$]*)\$/g, '$1');

/** Plain-text version for history, copying and follow-up questions. */
function solutionText(solution, report = null) {
  const lines = [];
  if (solution.question) lines.push(`Question: ${plain(solution.question)}`);
  lines.push(`Mark scheme: ${solution.board}`);
  solution.parts.forEach((p, i) => {
    if (p.label) lines.push('', `Part ${p.label}`);
    for (const s of p.steps) lines.push(`  ${plain(s.working)}${s.marks ? `   [${s.marks}]` : ''}${s.reason ? `   (${plain(s.reason)})` : ''}`);
    lines.push(`  Answer: ${plain(p.answer)}`);
    const r = report?.parts[i];
    if (r) lines.push(r.unverified ? '  Not verified' : `  Checked by Rey: ${r.passed}/${r.results.length}`);
  });
  if (solution.tips.length) lines.push('', ...solution.tips.map((t) => `Tip: ${plain(t)}`));
  return lines.join('\n');
}

module.exports = { MATH_JSON_SCHEMA, sanitizeSolution, normalizeMarks, solutionText, LIMITS };
