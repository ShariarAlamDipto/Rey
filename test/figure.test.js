'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeFigure, summarizeFigure, FIGURE_JSON_SCHEMA } = require('../src/main/figure-schema');
const { checkFigure, checkSummary, bearing } = require('../src/main/figure-check');
const { askFigure } = require('../src/main/providers/figure');
const { wantsFigure, figureBeats } = require('../src/main/figure-request');

/** Cuboid ABCDEFGH, 8 x 6 x 4 cm, with the space diagonal AG and the angle GAC. */
function cuboid(overrides = {}) {
  const P = { A: [0, 0, 0], B: [8, 0, 0], C: [8, 6, 0], D: [0, 6, 0], E: [0, 0, 4], F: [8, 0, 4], G: [8, 6, 4], H: [0, 6, 4], ...overrides };
  const e = (a, b, style = 'solid', label = '') => ({ id: a + b, from: a, to: b, style, label });
  return {
    is_figure: true, title: 'Cuboid ABCDEFGH', unit: 'cm',
    points: Object.entries(P).map(([id, [x, y, z]]) => ({ id, x, y, z })),
    edges: [e('A', 'B', 'solid', '8 cm'), e('B', 'C', 'solid', '6 cm'), e('C', 'D', 'dashed'), e('D', 'A', 'dashed'), e('E', 'F'), e('F', 'G'), e('G', 'H'), e('H', 'E'),
      e('A', 'E'), e('B', 'F'), e('C', 'G', 'solid', '4 cm'), e('D', 'H', 'dashed'), e('A', 'G', 'construction'), e('A', 'C', 'construction')],
    faces: [{ id: 'ABCD', points: ['A', 'B', 'C', 'D'] }, { id: 'ABFE', points: ['A', 'B', 'F', 'E'] }],
    angles: [{ id: 'th', at: 'A', from: 'C', to: 'G', label: 'θ', right: false }, { id: 'rC', at: 'C', from: 'A', to: 'G', label: '', right: true }],
    norths: [], ground: ['A', 'B', 'C', 'D'], vertical: ['CG'],
    given: [
      { kind: 'length', a: 'A', b: 'B', c: '', value: 8, text: 'AB = 8 cm' },
      { kind: 'length', a: 'B', b: 'C', c: '', value: 6, text: 'BC = 6 cm' },
      { kind: 'length', a: 'C', b: 'G', c: '', value: 4, text: 'CG = 4 cm' },
    ],
    asked: 'the angle between AG and the base ABCD',
    explanation: [{ say: 'AG is the space diagonal.', focus: ['AG', 'ghost'] }],
    assumptions: [], unreadable: [],
  };
}

test('figure schema is strict JSON (every property required, no extras)', () => {
  const walk = (s) => {
    if (s.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort()); Object.values(s.properties).forEach(walk); }
    if (s.type === 'array' && s.items) walk(s.items);
  };
  walk(FIGURE_JSON_SCHEMA);
});

test('a valid figure is accepted; unknown focus ids are dropped', () => {
  const r = sanitizeFigure(cuboid());
  assert.equal(r.ok, true);
  assert.deepEqual(r.figure.explanation[0].focus, ['AG']);
  assert.equal(r.figure.faces[0].color.startsWith('#'), true);
});

test('broken figures are rejected whole with a reason', () => {
  const bad = [
    [{ ...cuboid(), edges: [{ id: 'AZ', from: 'A', to: 'Z', style: 'solid', label: '' }] }, /unknown point "Z"/],
    [{ ...cuboid(), points: [...cuboid().points, { id: 'A', x: 1, y: 1, z: 1 }] }, /duplicate id "A"/],
    [cuboid({ B: [Infinity, 0, 0] }), /bad coordinates/],
    [{ ...cuboid(), points: Array.from({ length: 41 }, (_, i) => ({ id: `P${i}`, x: i, y: 0, z: 0 })) }, /too many points/],
    [{ ...cuboid(), given: [{ kind: 'angle', a: 'A', b: 'B', c: 'C', value: 400, text: '' }] }, /out of range/],
    [{ ...cuboid(), points: [{ id: 'A<script>', x: 0, y: 0, z: 0 }, { id: 'B', x: 1, y: 0, z: 0 }] }, /bad point id/],
  ];
  for (const [fig, why] of bad) {
    const r = sanitizeFigure(fig);
    assert.equal(r.ok, false);
    assert.match(r.error, why);
  }
  assert.equal(sanitizeFigure({ ...cuboid(), is_figure: false }).notFigure, true);
});

test('checks re-measure every given length, right angle and face', () => {
  const r = checkFigure(sanitizeFigure(cuboid()).figure);
  assert.equal(r.failed, 0);
  assert.equal(r.checks.length, 3 + 1 + 1 + 1 + 2); // lengths, floor, upright CG, right angle, faces
  const wrong = checkFigure(sanitizeFigure(cuboid({ G: [8, 6, 5], C: [8, 6, 0] })).figure);
  const cg = wrong.checks.find((c) => c.text === 'CG = 4 cm');
  assert.equal(cg.ok, false);
  assert.match(cg.detail, /CG = 5 cm, not 4 cm/);
  const bent = checkFigure(sanitizeFigure(cuboid({ D: [0, 6, 1] })).figure);
  assert.equal(bent.checks.find((c) => c.text === 'face ABCD is flat').ok, false);
});

test('angles and bearings are checked in degrees; bearings clockwise from north', () => {
  assert.equal(Math.round(bearing({ x: 0, y: 0 }, { x: 1, y: 0 })), 90);
  assert.equal(Math.round(bearing({ x: 0, y: 0 }, { x: -1, y: 0 })), 270);
  assert.equal(Math.round(bearing({ x: 0, y: 0 }, { x: 0, y: -1 })), 180);
  const s65 = Math.sin((65 * Math.PI) / 180) * 8; const c65 = Math.cos((65 * Math.PI) / 180) * 8;
  const fig = sanitizeFigure({
    is_figure: true, title: 'Bearings', unit: 'km', points: [{ id: 'A', x: 0, y: 0, z: 0 }, { id: 'B', x: s65, y: c65, z: 0 }, { id: 'C', x: s65, y: c65 - 5, z: 0 }],
    edges: [{ id: 'AB', from: 'A', to: 'B', style: 'solid', label: '8 km' }], faces: [], angles: [], norths: [{ at: 'A' }, { at: 'B' }],
    given: [{ kind: 'bearing', a: 'A', b: 'B', c: '', value: 65, text: 'bearing 065°' }, { kind: 'length', a: 'A', b: 'B', c: '', value: 8, text: 'AB = 8 km' },
      { kind: 'bearing', a: 'B', b: 'C', c: '', value: 180, text: 'C is due south of B' }, { kind: 'angle', a: 'A', b: 'B', c: 'C', value: 65, text: 'angle ABC = 65°' }],
    asked: '', explanation: [], assumptions: ['AC not given'], unreadable: [],
  }).figure;
  const r = checkFigure(fig);
  assert.equal(r.failed, 0, JSON.stringify(r.checks.filter((c) => !c.ok)));
  assert.match(checkSummary(r, fig), /All 4 measurements .* 1 assumption noted/);
  const off = checkFigure({ ...fig, given: [{ kind: 'bearing', a: 'A', b: 'B', c: '', value: 70, text: 'bearing 070°' }] });
  assert.match(off.checks[0].detail, /065°, not 070°/);
});

test('askFigure: correct first answer = one call; a mismatch gets ONE repair with the exact problems', async () => {
  const calls = [];
  const ok = await askFigure({ call: async (r) => { calls.push(r); return { ok: true, raw: cuboid(), meta: { inTokens: 10, outTokens: 5 } }; }, provider: 'claude', question: 'make this 3d', jpeg: null, settings: {}, cwd: '.' });
  assert.equal(ok.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(ok.repairUsed, false);

  const prompts = [];
  const answers = [cuboid({ G: [8, 6, 5] }), cuboid()];
  const fixed = await askFigure({ call: async (r) => { prompts.push(r.text); return { ok: true, raw: answers.shift(), meta: { inTokens: 10, outTokens: 5 } }; }, provider: 'claude', question: 'make this 3d', jpeg: null, settings: {}, cwd: '.' });
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /CG = 4 cm: model has CG = 5 cm, not 4 cm/);
  assert.equal(fixed.report.failed, 0);
  assert.equal(fixed.repairUsed, true);
  assert.equal(fixed.meta.inTokens, 20); // usage of both calls is counted

  // Still wrong after the repair: shown honestly, never a third call.
  let n = 0;
  const stuck = await askFigure({ call: async () => { n += 1; return { ok: true, raw: cuboid({ G: [8, 6, 5] }) }; }, provider: 'claude', question: 'x', jpeg: null, settings: {}, cwd: '.' });
  assert.equal(n, 2);
  assert.equal(stuck.ok, true);
  assert.equal(stuck.report.failed > 0, true);
});

test('askFigure: not a figure falls back; invalid data gets the single repair', async () => {
  const nf = await askFigure({ call: async () => ({ ok: true, raw: { ...cuboid(), is_figure: false } }), provider: 'claude', question: 'x', jpeg: null, settings: {}, cwd: '.' });
  assert.equal(nf.notFigure, true);
  const answers = [{ ...cuboid(), edges: [{ id: 'AZ', from: 'A', to: 'Z', style: 'solid', label: '' }] }, cuboid()];
  const prompts = [];
  const r = await askFigure({ call: async (req) => { prompts.push(req.text); return { ok: true, raw: answers.shift() }; }, provider: 'claude', question: 'x', jpeg: null, settings: {}, cwd: '.' });
  assert.equal(r.ok, true);
  assert.match(prompts[1], /unknown point "Z"/);
});

test('figure routing: "make this 3D" with a screenshot, and every follow-up while a figure is open', () => {
  assert.equal(wantsFigure('can you make a 3D version of this diagram', { hasImage: true, figureOpen: false }), true);
  assert.equal(wantsFigure('show me this question as a rotatable model', { hasImage: true, figureOpen: false }), true);
  assert.equal(wantsFigure('make a 3D version of this diagram', { hasImage: false, figureOpen: false }), false);
  assert.equal(wantsFigure('what does this button do', { hasImage: true, figureOpen: false }), false);
  assert.equal(wantsFigure('draw the line from A to G', { hasImage: false, figureOpen: true }), true);
});

test('figure summary keeps ids for edits; beats end with what was checked', () => {
  const f = sanitizeFigure(cuboid()).figure;
  const s = JSON.parse(summarizeFigure(f));
  assert.deepEqual(s.points[6], ['G', 8, 6, 4]);
  const beats = figureBeats(f, 'All 6 measurements and marks match the diagram.', false);
  assert.equal(beats.at(-1).say, 'All 6 measurements and marks match the diagram.');
  assert.deepEqual(beats[0].focus, ['AG']);
});
