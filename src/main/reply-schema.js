'use strict';
// Structured teach reply shared by every provider, plus a strict sanitiser.
// A reply is a list of BEATS: each beat is one spoken line plus the marks drawn while it is
// spoken and the visual parts highlighted (speech-paced drawing). Optionally a 3D model or
// diagram, and a task Rey can do for the user. Model output is untrusted: only whitelisted
// primitives with clamped, normalised coordinates ever reach a renderer.

const { VISUAL_JSON_SCHEMA, sanitizeVisual, diagnoseVisual, cleanColor } = require('./visual-schema');
const { OBSERVATION_SCHEMA, sanitizeObservation } = require('./observation-schema');
const { cleanWriting } = require('./handwriting');

const ANNOTATION_KINDS = Object.freeze(['arrow', 'circle', 'box', 'label', 'highlight', 'underline', 'path', 'write', 'note']);
const MARK_COLORS = Object.freeze(['red', 'yellow', 'green', 'blue', 'purple', 'white']);
const LIMITS = Object.freeze({ speech: 1200, beat: 400, beats: 8, details: 4000, label: 60, annotations: 12, task: 300, points: 40 });

const MARK_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'x', 'y', 'w', 'h', 'label', 'color', 'points', 'text'],
  properties: {
    kind: { type: 'string', enum: [...ANNOTATION_KINDS] },
    x: { type: ['number', 'null'], description: 'Normalized x: center for screen marks; top-left for write/note. For write only, null continues the writing card.' },
    y: { type: ['number', 'null'], description: 'Normalized y: center for screen marks; top-left for write/note. For write only, null continues the writing card.' },
    w: { type: 'number', description: 'Width 0..1 for circle/box/highlight/underline, else 0.' },
    h: { type: 'number', description: 'Height 0..1 for circle/box/highlight, else 0.' },
    label: { type: 'string', description: 'Short label (max 60 chars) or empty.' },
    text: { type: 'string', maxLength: 400, description: 'For write/note: handwriting text, with line breaks, x^2 and a_1 supported. Empty for other marks.' },
    color: { type: 'string', enum: [...MARK_COLORS] },
    points: { type: 'array', description: 'For kind=path only: [[x,y],...] normalised, max 40 points; else [].', items: { type: 'array', items: { type: 'number' } } },
  },
});

/** JSON Schema handed to the CLIs. Strict form (all keys required) so Codex accepts it. */
const REPLY_JSON_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['beats', 'details', 'task', 'visual', 'observation'],
  properties: {
    beats: {
      type: 'array',
      minItems: 1,
      maxItems: LIMITS.beats,
      description: 'The spoken answer split into 1-6 short lines, in order. Marks appear while their line is spoken.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['say', 'marks', 'focus'],
        properties: {
          say: { type: 'string', description: 'One short spoken sentence. No markdown.' },
          marks: { type: 'array', items: MARK_SCHEMA },
          focus: { type: 'array', items: { type: 'string' }, description: 'Ids of visual objects to highlight during this line, else [].' },
        },
      },
    },
    details: { type: 'string', description: 'Optional extra written detail (steps, code). Empty string if none.' },
    task: {
      type: 'string',
      description: 'If the user asked you to DO something on their computer, a one-line goal for doing it. Otherwise empty string.',
    },
    visual: VISUAL_JSON_SCHEMA,
    observation: OBSERVATION_SCHEMA,
  },
});

const clamp01 = (n) => Math.min(1, Math.max(0, n));
const isFiniteNumber = (n) => typeof n === 'number' && Number.isFinite(n);
const cleanText = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max) : '');

function cleanPoints(points) {
  if (!Array.isArray(points)) return [];
  return points.slice(0, LIMITS.points)
    .filter((p) => Array.isArray(p) && isFiniteNumber(p[0]) && isFiniteNumber(p[1]))
    .map((p) => [clamp01(p[0]), clamp01(p[1])]);
}

/**
 * @param {unknown} raw
 * @returns {{kind:string,x:number|null,y:number|null,w:number,h:number,label:string,color:string,points:number[][],text?:string} | null}
 */
function sanitizeAnnotation(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const a = /** @type {Record<string, unknown>} */ (raw);
  if (!ANNOTATION_KINDS.includes(/** @type {string} */ (a.kind))) return null;
  if (a.kind === 'write' || a.kind === 'note') {
    const text = typeof a.text === 'string' ? cleanWriting(a.text) : '';
    const positioned = isFiniteNumber(a.x) && isFiniteNumber(a.y);
    const continuation = a.kind === 'write' && a.x == null && a.y == null;
    if (!text || (!positioned && !continuation)) return null;
    return Object.freeze({ kind: a.kind, text, x: positioned ? clamp01(a.x) : null, y: positioned ? clamp01(a.y) : null,
      w: isFiniteNumber(a.w) ? clamp01(a.w) : 0, h: 0, label: '', points: [],
      color: MARK_COLORS.includes(a.color) ? a.color : a.kind === 'note' ? 'red' : 'blue' });
  }
  const points = a.kind === 'path' ? cleanPoints(a.points) : [];
  if (a.kind === 'path' && points.length < 2) return null;
  const x = isFiniteNumber(a.x) ? a.x : points[0]?.[0];
  const y = isFiniteNumber(a.y) ? a.y : points[0]?.[1];
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) return null;
  return Object.freeze({
    kind: /** @type {string} */ (a.kind),
    x: clamp01(x),
    y: clamp01(y),
    w: isFiniteNumber(a.w) ? clamp01(a.w) : 0,
    h: isFiniteNumber(a.h) ? clamp01(a.h) : 0,
    label: cleanText(a.label, LIMITS.label),
    color: MARK_COLORS.includes(/** @type {string} */ (a.color)) ? /** @type {string} */ (a.color) : 'red',
    points,
  });
}

/** Accepts the beat format, or the older {speech, annotations} format as a single beat. */
function toRawBeats(v) {
  if (Array.isArray(v.beats)) return v.beats;
  return [{ say: v.speech, marks: v.annotations, focus: [] }];
}

/**
 * Validates provider output. Accepts an object or a JSON string.
 * @returns {{ok:true, reply:object} | {ok:false, error:string}}
 */
function sanitizeReply(raw) {
  let value = raw;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return { ok: false, error: 'Reply was not valid JSON.' }; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'Reply was not an object.' };
  const v = /** @type {Record<string, any>} */ (value);
  const visual = sanitizeVisual(v.visual);
  if (v.visual && ['3d', 'diagram'].includes(v.visual.kind) && !visual) {
    return { ok: false, error: `Visual: ${diagnoseVisual(v.visual)}` };
  }
  const visualIds = new Set(visual ? visual.objects.map((o) => o.id) : []);
  const source = v.observation ? sanitizeObservation(v.observation, visual) : { ok: true, observation: null };
  if (!source.ok) return { ok: false, error: 'Source: invalid evidence bounds, duplicate identities or unresolved source/part relationships.' };
  let markBudget = LIMITS.annotations;
  const beats = [];
  for (const b of toRawBeats(v).slice(0, LIMITS.beats)) {
    if (!b || typeof b !== 'object') continue;
    const say = cleanText(b.say, LIMITS.beat);
    const marks = (Array.isArray(b.marks) ? b.marks : []).slice(0, Math.max(0, markBudget)).map(sanitizeAnnotation).filter(Boolean);
    markBudget -= marks.length;
    const focus = (Array.isArray(b.focus) ? b.focus : []).slice(0, 40).filter((id) => visualIds.has(id)).slice(0, 10);
    if (say || marks.length) beats.push(Object.freeze({ say, marks: Object.freeze(marks), focus: Object.freeze(focus) }));
  }
  const speech = beats.map((b) => b.say).filter(Boolean).join(' ').slice(0, LIMITS.speech);
  const details = cleanText(v.details, LIMITS.details);
  if (!speech && !details) return { ok: false, error: 'Reply contained no text.' };
  const annotations = beats.flatMap((b, i) => b.marks.map((m) => Object.freeze({ ...m, beat: i })));
  return {
    ok: true,
    reply: Object.freeze({
      speech, details, beats: Object.freeze(beats), annotations: Object.freeze(annotations),
      task: cleanText(v.task, LIMITS.task), visual, observation: source.observation,
    }),
  };
}

module.exports = { REPLY_JSON_SCHEMA, ANNOTATION_KINDS, MARK_COLORS, LIMITS, sanitizeReply, sanitizeAnnotation, cleanColor };
