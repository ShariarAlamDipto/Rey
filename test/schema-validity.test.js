'use strict';
// Guards against schemas the CLIs reject outright (a rejected --json-schema means Rey cannot
// answer anything). Checks every enum for duplicates and every object for strict shape.
const test = require('node:test');
const assert = require('node:assert/strict');
const { REPLY_JSON_SCHEMA } = require('../src/main/reply-schema');
const { DRIVE_JSON_SCHEMA } = require('../src/main/drive-actions');

function walk(schema, where, visit) {
  visit(schema, where);
  if (schema.properties) for (const [k, v] of Object.entries(schema.properties)) walk(v, `${where}.${k}`, visit);
  if (schema.items && !Array.isArray(schema.items)) walk(schema.items, `${where}[]`, visit);
  for (const key of ['anyOf', 'oneOf', 'allOf']) if (Array.isArray(schema[key])) schema[key].forEach((s, i) => walk(s, `${where}.${key}[${i}]`, visit));
}

for (const [name, schema] of Object.entries({ reply: REPLY_JSON_SCHEMA, drive: DRIVE_JSON_SCHEMA })) {
  test(`${name} schema: no duplicate enum values anywhere`, () => {
    walk(schema, name, (s, where) => {
      if (Array.isArray(s.enum)) assert.equal(new Set(s.enum).size, s.enum.length, `${where} has duplicate enum values: ${s.enum}`);
    });
  });

  test(`${name} schema: is plain JSON and every object is strict`, () => {
    assert.deepEqual(JSON.parse(JSON.stringify(schema)), schema);
    walk(schema, name, (s, where) => {
      if (s.type === 'object') {
        assert.equal(s.additionalProperties, false, where);
        assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort(), where);
      }
      if (s.type === 'array') assert.ok(s.items && typeof s.items === 'object' && !Array.isArray(s.items), `${where} items must be a schema`);
    });
  });
}

test('rod (segment) parts with unused h/d = 0 are valid; real size errors are still rejected', () => {
  const { sanitizeVisual } = require('../src/main/visual-schema');
  const P = (o) => ({ x: 0, y: 0, z: 0, w: 1, h: 1, d: 1, rx: 0, ry: 0, rz: 0, color: '#888888', label: '', animate: 'none', profile: [], holes: [], start: [], end: [], ...o });
  // The exact pattern Claude produced for a desk lamp / bicycle frame.
  const lamp = sanitizeVisual({ kind: '3d', title: 'Desk lamp', objects: [
    P({ id: 'base', shape: 'cylinder', w: 1.2, h: 0.15 }),
    P({ id: 'lowerArm', shape: 'segment', w: 0.08, h: 0, d: 0, start: [0, 0.1, 0], end: [0.4, 1.4, 0] }),
    P({ id: 'spoke', shape: 'segment', w: 0.015, h: 0, d: 0, start: [0, 0, 0], end: [0, 0.5, 0] }),
  ] });
  assert.ok(lamp, 'lamp with rods must validate');
  assert.equal(lamp.objects.find((o) => o.id === 'spoke').w, 0.02);
  assert.equal(sanitizeVisual({ kind: '3d', objects: [P({ id: 'b', shape: 'box', h: 0 })] }), null);
});

test('2D diagrams (depth 0) and flat 3D shapes validate; a broken visual can be dropped without losing the answer', () => {
  const { sanitizeVisual } = require('../src/main/visual-schema');
  const { sanitizeReply } = require('../src/main/reply-schema');
  const { stripVisual } = require('../src/main/providers');
  const P = (o) => ({ x: 0.5, y: 0.5, z: 0, w: 0.2, h: 0.2, d: 0, rx: 0, ry: 0, rz: 0, color: '#3b82f6', label: '', animate: 'none', profile: [], holes: [], start: [], end: [], ...o });
  // Exact parts Claude returned for "draw a diagram of the water cycle".
  const water = sanitizeVisual({ kind: 'diagram', title: 'Water cycle', objects: [
    P({ id: 'sky', shape: 'rect', x: 0, y: 0, w: 1, h: 0.7 }),
    P({ id: 'sun', shape: 'circle', x: 0.04, y: 0.04, w: 0.12, h: 0.14 }),
    P({ id: 'evap', shape: 'arrow2d', x: 0.22, y: 0.68, w: 0.08, h: -0.4 }),
  ] });
  assert.ok(water, 'flat diagram with d=0 must validate');
  assert.ok(sanitizeVisual({ kind: '3d', title: 'floor', objects: [P({ id: 'floor', shape: 'plane', x: 0, y: 0, w: 3, h: 3, d: 0 })] }), 'flat 3D plane with d=0 must validate');

  const raw = { beats: [{ say: 'Here is how it works.', marks: [], focus: ['bad'] }], details: '', task: '',
    visual: { kind: '3d', title: 'x', objects: [P({ id: 'bad', shape: 'box', x: 0, y: 0, w: 1, h: 0, d: 1 })] } };
  assert.equal(sanitizeReply(raw).ok, false, 'the broken visual is still rejected');
  const kept = sanitizeReply(stripVisual(raw));
  assert.equal(kept.ok, true, 'the spoken answer survives without the visual');
  assert.equal(kept.reply.visual, null);
  assert.equal(kept.reply.speech, 'Here is how it works.');
});
