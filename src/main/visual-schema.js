'use strict';
// Declarative visuals Rey can show in a floating card: a rotatable 3D model or a 2D diagram.
// Model output is data only (whitelisted shapes, clamped numbers, short labels); it is never
// executed. Stable object ids let follow-ups edit the same visual (recolour, move, add...).

const { normalizeGeometry, triangleBudget } = require('../shared/geometry-contract');
const SHAPES_3D = Object.freeze(['box', 'cube', 'sphere', 'cylinder', 'cone', 'torus', 'capsule', 'pyramid', 'plane', 'ring', 'arrow', 'square', 'triangle', 'circle', 'triangularPrism', 'polygon', 'extrusion', 'segment']);
const SHAPES_2D = Object.freeze(['rect', 'square', 'triangle', 'circle', 'ellipse', 'line', 'arrow2d', 'text', 'polygon']);
const ANIMATIONS = Object.freeze(['none', 'spin', 'pulse']);
const MAX_OBJECTS = 40;
const NAMED_COLORS = Object.freeze({
  red: '#ef4444', orange: '#f97316', yellow: '#facc15', green: '#22c55e', teal: '#14b8a6', blue: '#3b82f6',
  purple: '#a855f7', pink: '#ec4899', white: '#f8fafc', gray: '#94a3b8', grey: '#94a3b8', black: '#1f2937', brown: '#92400e',
});

const OBJECT_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['id', 'shape', 'x', 'y', 'z', 'w', 'h', 'd', 'rx', 'ry', 'rz', 'color', 'label', 'animate', 'profile', 'holes', 'start', 'end'],
  properties: {
    id: { type: 'string', description: 'Stable short id, e.g. "piston". Reuse ids when editing.' },
    // Deduplicated: Claude Code rejects a JSON Schema whose enum repeats a value, which made
    // every request fail (square/triangle/circle exist in both the 3D and 2D lists).
    shape: { type: 'string', enum: [...new Set([...SHAPES_3D, ...SHAPES_2D])] },
    x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' },
    w: { type: 'number' }, h: { type: 'number' }, d: { type: 'number' },
    rx: { type: 'number' }, ry: { type: 'number' }, rz: { type: 'number' },
    color: { type: 'string', description: 'Hex like #3b82f6 or a basic colour name.' },
    label: { type: 'string', description: 'Short part name shown on the visual (max 40 chars) or empty.' },
    animate: { type: 'string', enum: [...ANIMATIONS] },
    profile: { type: 'array', maxItems: 256, items: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number' } }, description: 'For polygon/extrusion: simple closed outline, 3+ vertices in local -0.5..0.5 x/y; no repeated closing vertex. Else [].' },
    holes: { type: 'array', maxItems: 8, items: { type: 'array', maxItems: 256, items: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number' } } }, description: 'Interior hole outlines, same coordinates; disjoint and wholly inside profile. Total vertices <=256. Else [].' },
    start: { type: 'array', maxItems: 3, items: { type: 'number' }, description: 'For segment: local [x,y,z] endpoint in world units; else [].' },
    end: { type: 'array', maxItems: 3, items: { type: 'number' }, description: 'For segment: second endpoint; diameter=w. Else [].' },
  },
});

const VISUAL_JSON_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'title', 'basis', 'assumptions', 'objects', 'constraints'],
  properties: {
    kind: { type: 'string', enum: ['none', '3d', 'diagram'], description: 'none = no visual this time.' },
    title: { type: 'string' },
    basis: { type: 'string', enum: ['exact', 'screen', 'schematic'], description: 'exact only for mathematical primitives; screen for a simplified interpretation of visible content; schematic for a teaching illustration.' },
    assumptions: { type: 'array', maxItems: 4, items: { type: 'string' }, description: 'Brief inferred/unknown dimensions or simplifications. Empty only when none are needed.' },
    objects: { type: 'array', maxItems: MAX_OBJECTS, items: OBJECT_SCHEMA },
    constraints: { type: 'array', maxItems: 128, items: { type: 'object', additionalProperties: false, required: ['kind', 'a', 'b'], properties: { kind: { type: 'string', enum: ['equalWidth', 'equalHeight', 'alignedX', 'alignedY', 'alignedZ'] }, a: { type: 'string' }, b: { type: 'string' } } }, description: 'Required geometric relationships between part IDs; local checks use tolerance 0.00001 scene units. Empty when not applicable.' },
  },
});

const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const num = (n, lo, hi, dflt) => (isNum(n) ? Math.min(hi, Math.max(lo, n)) : dflt);
const text = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, max) : '');

function cleanColor(c, fallback = '#94a3b8') {
  if (typeof c !== 'string') return fallback;
  const v = c.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  return Object.hasOwn(NAMED_COLORS, v) ? NAMED_COLORS[v] : fallback;
}

/**
 * Validates a visual. Returns null when there is nothing (or nothing valid) to show.
 * 3D: x/y/z in scene units (scene is fitted automatically), w/h/d sizes 0.02..10, rotations in degrees.
 * Diagram: x/y/w/h in 0..1 of the card; lines/arrows go from (x,y) to (x+w, y+h).
 */
/** Size/rotation fields that a shape ignores (its geometry comes from other fields). */
const UNUSED_FIELDS = Object.freeze({
  segment: ['h', 'd', 'rx', 'ry', 'rz'],
  // Flat 3D shapes have no depth.
  plane: ['d'], ring: ['d'], circle: ['d'], square: ['d'], triangle: ['d'], polygon: ['d'],
});
// 2D diagrams are flat: depth and 3D rotations never apply (the model correctly sends 0).
const UNUSED_IN_DIAGRAMS = Object.freeze(['z', 'd', 'rx', 'ry']);

function sanitizeVisual(raw) {
  if (!raw || typeof raw !== 'object' || !['3d', 'diagram'].includes(raw.kind) || !Array.isArray(raw.objects) || raw.objects.length > MAX_OBJECTS) return null;
  const allowed = raw.kind === '3d' ? SHAPES_3D : SHAPES_2D;
  const seen = new Set();
  const objects = [];
  for (let o of raw.objects.slice(0, MAX_OBJECTS)) {
    // Never silently remove an unsupported part and present the remainder as a complete model.
    if (!o || typeof o !== 'object' || !allowed.includes(o.shape)) return null;
    const is3d = raw.kind === '3d';
    const ranges = { x: is3d ? [-20, 20] : [-0.5, 1.5], y: is3d ? [-20, 20] : [-0.5, 1.5], z: [-20, 20], w: is3d ? [0.02, 10] : [-1, 1], h: is3d ? [0.02, 10] : [-1, 1], d: [0.02, 10], rx: [-360, 360], ry: [-360, 360], rz: [-360, 360] };
    // Fields a shape does not use are not range-checked (a segment is defined by start/end and
    // diameter w, so the model correctly sends h=d=0); rejecting them discarded every model
    // containing a rod (lamps, bicycles...).
    for (const key of [...(UNUSED_FIELDS[o.shape] || []), ...(is3d ? [] : UNUSED_IN_DIAGRAMS)]) delete ranges[key];
    // A hair-thin rod is drawn at the minimum visible thickness rather than rejected.
    if (o.shape === 'segment' && isNum(o.w) && o.w > 0 && o.w < 0.02) o = { ...o, w: 0.02 };
    for (const [key, [lo, hi]] of Object.entries(ranges)) if (o[key] !== undefined && (!isNum(o[key]) || o[key] < lo || o[key] > hi)) return null;
    const geometry = normalizeGeometry(o);
    if (!geometry) return null;
    let id = text(o.id, 32).replace(/[^\w-]/g, '_') || `part${objects.length + 1}`;
    if (seen.has(id)) return null;
    seen.add(id);
    const part = {
      id,
      shape: o.shape,
      x: num(o.x, is3d ? -20 : -0.5, is3d ? 20 : 1.5, is3d ? 0 : 0.5),
      y: num(o.y, is3d ? -20 : -0.5, is3d ? 20 : 1.5, is3d ? 0 : 0.5),
      z: num(o.z, -20, 20, 0),
      w: num(o.w, is3d ? 0.02 : -1, is3d ? 10 : 1, is3d ? 1 : 0.2),
      h: num(o.h, is3d ? 0.02 : -1, is3d ? 10 : 1, is3d ? 1 : 0.2),
      d: num(o.d, 0.02, 10, 1),
      rx: num(o.rx, -360, 360, 0),
      ry: num(o.ry, -360, 360, 0),
      rz: num(o.rz, -360, 360, 0),
      color: cleanColor(o.color),
      label: text(o.label, 40),
      animate: ANIMATIONS.includes(o.animate) ? o.animate : 'none',
      ...geometry,
    };
    // Mathematical constraints are enforced locally, not estimated by the language model.
    if (['square', 'triangle', 'circle', 'cube', 'triangularPrism'].includes(part.shape)) {
      part.w = Math.max(0.02, Math.abs(part.w));
      const heightRatio = ['triangle', 'triangularPrism'].includes(part.shape) ? Math.sqrt(3) / 2 : 1;
      part.h = part.w * heightRatio * (is3d ? 1 : 1000 / 700);
      if (part.shape === 'cube') part.d = part.w;
    }
    objects.push(Object.freeze(part));
  }
  if (!objects.length || (raw.kind === '3d' && triangleBudget(objects) > 100000)) return null;
  const constraints = raw.constraints ?? [];
  if (!Array.isArray(constraints) || constraints.length > 128) return null;
  const fields = { equalWidth: 'w', equalHeight: 'h', alignedX: 'x', alignedY: 'y', alignedZ: 'z' };
  const checkedConstraints = [];
  for (const c of constraints) {
    const a = objects.find((o) => o.id === c?.a), b = objects.find((o) => o.id === c?.b);
    if (!a || !b || !Object.hasOwn(fields, c.kind) || Math.abs(a[fields[c.kind]] - b[fields[c.kind]]) > 1e-5) return null;
    checkedConstraints.push(Object.freeze({ kind: c.kind, a: a.id, b: b.id }));
  }
  return Object.freeze({
    kind: raw.kind, title: text(raw.title, 80) || (raw.kind === '3d' ? '3D model' : 'Diagram'),
    basis: ['exact', 'screen', 'schematic'].includes(raw.basis) ? raw.basis : 'schematic',
    assumptions: Object.freeze((Array.isArray(raw.assumptions) ? raw.assumptions : []).slice(0, 4).map((s) => text(s, 160)).filter(Boolean)),
    objects: Object.freeze(objects),
    constraints: Object.freeze(checkedConstraints),
    quality: Object.freeze({ geometry: 'validated', constraintCount: checkedConstraints.length, sourceFidelity: 'not independently verified' }),
  });
}

function diagnoseVisual(raw) {
  if (!Array.isArray(raw?.objects) || !raw.objects.length) return 'No geometric parts supplied.';
  if (raw.objects.length > MAX_OBJECTS) return 'More than 40 parts; simplify explicitly, do not truncate.';
  const allowed = raw.kind === '3d' ? SHAPES_3D : SHAPES_2D;
  for (const o of raw.objects) {
    if (!allowed.includes(o?.shape)) return `Unsupported shape ${text(o?.shape, 40)}.`;
    if (!normalizeGeometry(o)) return `Invalid outline, holes or endpoints for part ${text(o.id, 32)}.`;
  }
  for (const c of Array.isArray(raw.constraints) ? raw.constraints.slice(0, 128) : []) {
    if (!c) continue;
    const key = { equalWidth: 'w', equalHeight: 'h', alignedX: 'x', alignedY: 'y', alignedZ: 'z' }[c.kind];
    const a = raw.objects.find((o) => o.id === c.a), b = raw.objects.find((o) => o.id === c.b);
    if (!key || !a || !b || Math.abs(a[key] - b[key]) > 1e-5) return `Required constraint ${text(c.kind, 30)} between ${text(c.a, 32)} and ${text(c.b, 32)} failed.`;
  }
  return 'Invalid dimensions, duplicate part identities or incomplete scene. Preserve requested parts and return bounded finite coordinates.';
}

/** Compact description of the open visual, sent with follow-up questions so edits keep ids. */
function summarizeVisual(v) {
  if (!v) return '';
  const r = (n) => n; // Full precision is authoritative for edits and dimension constraints.
  return JSON.stringify({
    kind: v.kind,
    title: v.title,
    basis: v.basis,
    assumptions: v.assumptions,
    constraints: v.constraints,
    geometry: v.objects.filter((o) => o.profile?.length || o.start?.length).map((o) => ({ id: o.id, profile: o.profile, holes: o.holes, start: o.start, end: o.end })),
    objects: v.objects.map((o) => [o.id, o.shape, o.color, o.label, r(o.x), r(o.y), r(o.z), r(o.w), r(o.h), r(o.d), r(o.rx), r(o.ry), r(o.rz), o.animate]),
  });
}

module.exports = { VISUAL_JSON_SCHEMA, SHAPES_3D, SHAPES_2D, sanitizeVisual, summarizeVisual, diagnoseVisual, cleanColor, NAMED_COLORS };
