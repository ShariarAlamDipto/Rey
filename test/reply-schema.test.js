'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeReply, sanitizeAnnotation, REPLY_JSON_SCHEMA, LIMITS } = require('../src/main/reply-schema');
const { sanitizeVisual, summarizeVisual, cleanColor } = require('../src/main/visual-schema');

const mark = (m) => ({ kind: 'arrow', x: 0.5, y: 0.5, w: 0, h: 0, label: '', color: 'red', points: [], ...m });
const part = (p) => ({ id: 'a', shape: 'box', x: 0, y: 0, z: 0, w: 1, h: 1, d: 1, rx: 0, ry: 0, rz: 0, color: '#ff0000', label: '', animate: 'none', ...p });

test('accepts beats: each line keeps its own marks, flattened annotations carry the beat index', () => {
  const r = sanitizeReply({
    beats: [
      { say: 'This is the File menu.', marks: [mark({ kind: 'circle', x: 0.1, y: 0.05, w: 0.05, h: 0.03, color: 'yellow' })], focus: [] },
      { say: 'Then click Save.', marks: [mark({ label: 'Save' })], focus: [] },
    ],
    details: '', task: '', visual: { kind: 'none', title: '', objects: [] },
  });
  assert.equal(r.ok, true);
  assert.equal(r.reply.speech, 'This is the File menu. Then click Save.');
  assert.deepEqual(r.reply.annotations.map((a) => [a.kind, a.beat]), [['circle', 0], ['arrow', 1]]);
  assert.equal(r.reply.annotations[0].color, 'yellow');
  assert.equal(r.reply.visual, null);
});

test('still accepts the older {speech, annotations} shape as one beat', () => {
  const r = sanitizeReply('{"speech":"Hi","details":"","annotations":[{"kind":"arrow","x":0.7,"y":0.7,"w":0,"h":0,"label":"Save"}]}');
  assert.equal(r.ok, true);
  assert.equal(r.reply.beats.length, 1);
  assert.equal(r.reply.annotations[0].label, 'Save');
});

test('rejects invalid JSON, arrays and empty replies', () => {
  assert.equal(sanitizeReply('{nope').ok, false);
  assert.equal(sanitizeReply([1, 2]).ok, false);
  assert.equal(sanitizeReply({ beats: [{ say: '  ', marks: [], focus: [] }], details: '' }).ok, false);
  assert.equal(sanitizeReply(null).ok, false);
});

test('marks: coordinates clamped; unknown kinds, NaN and string numbers dropped; paths need 2+ points', () => {
  const r = sanitizeReply({
    beats: [{
      say: 'x',
      marks: [
        mark({ kind: 'circle', x: 1.7, y: -2, w: 5, h: 0.1 }),
        mark({ kind: 'script' }),
        mark({ x: Number.NaN }),
        mark({ kind: 'box', x: '0.5' }),
        mark({ kind: 'path', points: [[0.1, 0.1]] }),
        mark({ kind: 'path', x: 0, y: 0, points: [[0.1, 0.2], [2, -1], ['a', 1], [0.5, 0.5]] }),
      ],
      focus: [],
    }],
  });
  assert.deepEqual(r.reply.annotations.map((a) => a.kind), ['circle', 'path']);
  assert.deepEqual([r.reply.annotations[0].x, r.reply.annotations[0].y, r.reply.annotations[0].w], [1, 0, 1]);
  assert.deepEqual(r.reply.annotations[1].points, [[0.1, 0.2], [1, 0], [0.5, 0.5]]);
});

test('limits beats, total marks, labels and text; strips control chars; bad colours default to red', () => {
  const beats = Array.from({ length: 20 }, () => ({ say: `a\u0007b${'s'.repeat(900)}`, marks: Array.from({ length: 5 }, () => mark({ kind: 'label', label: 'L'.repeat(200), color: 'chartreuse' })), focus: [] }));
  const r = sanitizeReply({ beats, details: '', task: '' });
  assert.equal(r.reply.beats.length, LIMITS.beats);
  assert.equal(r.reply.annotations.length, LIMITS.annotations);
  assert.equal(r.reply.annotations[0].label.length, LIMITS.label);
  assert.equal(r.reply.annotations[0].color, 'red');
  assert.ok(r.reply.beats[0].say.startsWith('ab'));
  assert.ok(r.reply.speech.length <= LIMITS.speech);
});

test('sanitizeAnnotation defaults missing w/h/colour', () => {
  assert.deepEqual(sanitizeAnnotation({ kind: 'arrow', x: 0.2, y: 0.3 }), { kind: 'arrow', x: 0.2, y: 0.3, w: 0, h: 0, label: '', color: 'red', points: [] });
});

test('visual: bounded parts validated, ids normalized; focus only keeps real ids', () => {
  const r = sanitizeReply({
    beats: [{ say: 'Here are the wheels.', marks: [], focus: ['wheel', 'ghost'] }],
    visual: { kind: '3d', title: 'Car', objects: [part({ id: 'wheel', shape: 'cylinder', w: 9, color: 'blue' }), part({ id: 'wheel_1' }), part({ id: 'x y!', x: 19 })] },
  });
  const v = r.reply.visual;
  assert.equal(v.kind, '3d');
  assert.deepEqual(v.objects.map((o) => o.id), ['wheel', 'wheel_1', 'x_y_']);
  assert.equal(v.objects[0].w, 9);
  assert.equal(v.objects[0].color, '#3b82f6');
  assert.equal(v.objects[2].x, 19);
  assert.deepEqual([...r.reply.beats[0].focus], ['wheel']);
});

test('visual: diagram only allows 2D shapes; "none" or empty gives no visual', () => {
  assert.equal(sanitizeVisual({ kind: 'diagram', title: 'x', objects: [part({ shape: 'box' })] }), null);
  const d = sanitizeVisual({ kind: 'diagram', title: '', objects: [part({ shape: 'arrow2d', x: 0.2, y: 0.2, w: 0.3, h: 0 })] });
  assert.equal(d.title, 'Diagram');
  assert.equal(d.objects[0].shape, 'arrow2d');
  assert.equal(sanitizeVisual({ kind: 'none', title: '', objects: [] }), null);
  assert.equal(sanitizeVisual({ kind: '3d', objects: 'nope' }), null);
});

test('colour cleaning and visual summary for follow-up edits', () => {
  assert.equal(cleanColor('#ABC'), '#aabbcc');
  assert.equal(cleanColor('Red'), '#ef4444');
  assert.equal(cleanColor('javascript:alert(1)'), '#94a3b8');
  const v = sanitizeVisual({ kind: '3d', title: 'Cube', objects: [part({ id: 'cube', label: 'Cube', x: 0.123 })] });
  assert.deepEqual(JSON.parse(summarizeVisual(v)).objects[0].slice(0, 5), ['cube', 'box', '#ff0000', 'Cube', 0.123]);
});

test('schema is strict everywhere (all properties required, no additional properties)', () => {
  const walk = (s, where) => {
    if (s.type === 'object') {
      assert.equal(s.additionalProperties, false, where);
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort(), where);
      for (const [k, v] of Object.entries(s.properties)) walk(v, `${where}.${k}`);
    }
    if (s.type === 'array' && s.items) walk(s.items, `${where}[]`);
  };
  walk(REPLY_JSON_SCHEMA, 'reply');
});
