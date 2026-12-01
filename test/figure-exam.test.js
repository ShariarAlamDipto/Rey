'use strict';
// IGCSE / IAL 3D trigonometry: the figure must stand on a level floor, masts must be upright,
// and the working must read like a mark scheme (M1 A1 B1...).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { sanitizeFigure, FIGURE_JSON_SCHEMA } = require('../src/main/figure-schema');
const { checkFigure } = require('../src/main/figure-check');
const { figureDetails, figureBeats } = require('../src/main/figure-request');
const { FIGURE_SYSTEM_PROMPT } = require('../src/main/figure-prompt');

const scaleModule = () => import(pathToFileURL(path.resolve(__dirname, '../src/renderer/common/figure-scale.mjs')).href);
const rad = (d) => (d * Math.PI) / 180;

/** The question from the owner's screen: mast AB = 45 m at A, X 2000 m due west of A, Y on a bearing of 320° from A, elevation of B from Y = 10°. */
function mast(overrides = {}) {
  const ay = 45 / Math.tan(rad(10));
  const P = { A: [0, 0, 0], B: [0, 0, 45], X: [-2000, 0, 0], Y: [ay * Math.sin(rad(320)), ay * Math.cos(rad(320)), 0], ...overrides };
  const e = (a, b, style = 'solid', label = '') => ({ id: a + b, from: a, to: b, style, label });
  return {
    is_figure: true, title: 'Mast AB with points X and Y', unit: 'm',
    points: Object.entries(P).map(([id, [x, y, z]]) => ({ id, x, y, z })),
    edges: [e('A', 'B', 'solid', '45 m'), e('A', 'X', 'solid', '2000 m'), e('A', 'Y'), e('Y', 'B', 'construction'), e('X', 'Y', 'construction')],
    faces: [{ id: 'AXY', points: ['A', 'X', 'Y'] }, { id: 'AYB', points: ['A', 'Y', 'B'] }],
    angles: [{ id: 'el', at: 'Y', from: 'A', to: 'B', label: '10°', right: false }, { id: 'rA', at: 'A', from: 'Y', to: 'B', label: '', right: true }],
    norths: [{ at: 'A' }, { at: 'X' }],
    ground: ['A', 'X', 'Y'],
    vertical: ['AB'],
    given: [
      { kind: 'length', a: 'A', b: 'B', c: '', value: 45, text: 'AB = 45 m' },
      { kind: 'length', a: 'A', b: 'X', c: '', value: 2000, text: 'X is 2000 m due west of A' },
      { kind: 'bearing', a: 'A', b: 'Y', c: '', value: 320, text: 'bearing of Y from A is 320°' },
      { kind: 'angle', a: 'A', b: 'Y', c: 'B', value: 10, text: 'angle of elevation of B from Y is 10°' },
    ],
    asked: 'the bearing of Y from X',
    answers: [{ kind: 'bearing', a: 'X', b: 'Y', c: '', value: 83.9, text: 'bearing of Y from X = 083.9°' }],
    explanation: [{ say: 'First use the upright triangle AYB to find AY.', focus: ['AYB'] }],
    solution: [
      { working: 'tan 10° = 45 / AY  ⇒  AY = 45 / tan 10° = 255.2 m', marks: 'M1 A1', focus: ['AYB', 'el'] },
      { working: 'Angle XAY = 320° − 270° = 50°', marks: 'B1', focus: ['AXY'] },
      { working: 'XY² = 2000² + 255.2² − 2 × 2000 × 255.2 × cos 50°  ⇒  XY = 1846 m', marks: 'M1 A1', focus: ['XY'] },
    ],
    assumptions: [], unreadable: [],
    ...(overrides.$ || {}),
  };
}

test('schema asks for the floor, the upright lines and mark-scheme working', () => {
  for (const key of ['ground', 'vertical', 'solution', 'answers']) assert.ok(FIGURE_JSON_SCHEMA.required.includes(key), key);
  const step = FIGURE_JSON_SCHEMA.properties.solution.items;
  assert.deepEqual([...step.required].sort(), ['focus', 'marks', 'working']);
});

test('the mast question is accepted and every check passes, including the level floor and the upright mast', () => {
  const r = sanitizeFigure(mast());
  assert.equal(r.ok, true, r.error);
  const report = checkFigure(r.figure);
  assert.equal(report.failed, 0, JSON.stringify(report.checks.filter((c) => !c.ok)));
  assert.ok(report.checks.some((c) => c.kind === 'ground' && c.ok));
  assert.ok(report.checks.some((c) => c.kind === 'vertical' && c.text.includes('AB')));
});

test('a tilted floor fails (the reported bug), and the problem names the point', () => {
  const y = mast().points.find((p) => p.id === 'Y');
  const tilted = checkFigure(sanitizeFigure(mast({ Y: [y.x, y.y, 30] })).figure);
  const floor = tilted.checks.find((c) => c.kind === 'ground');
  assert.equal(floor.ok, false);
  assert.match(floor.detail, /Y is 30 m above the floor/);
});

test('a leaning mast fails the upright check', () => {
  const r = checkFigure(sanitizeFigure(mast({ B: [10, 0, 45] })).figure);
  const up = r.checks.find((c) => c.kind === 'vertical');
  assert.equal(up.ok, false);
  assert.match(up.detail, /leans/);
});

test('an unlisted floor is the points at height 0; a figure floating above the floor fails', () => {
  const inferred = checkFigure(sanitizeFigure({ ...mast(), ground: [] }).figure).checks.find((c) => c.kind === 'ground');
  assert.equal(inferred.ok, true);
  assert.match(inferred.text, /A, X, Y at height 0/);
  const lifted = mast({ A: [0, 0, 30], B: [0, 0, 75], X: [-2000, 0, 30], Y: [-164.04, 195.5, 30] });
  const floor = checkFigure(sanitizeFigure({ ...lifted, ground: [] }).figure).checks.find((c) => c.kind === 'ground');
  assert.equal(floor.ok, false);
  assert.match(floor.detail, /which points are on the horizontal ground/);
  // A flat bearings diagram needs no floor list.
  const flat = mast({ B: [0, 0, 0] });
  const f = sanitizeFigure({ ...flat, ground: [], vertical: [], edges: flat.edges.filter((e) => e.id !== 'AB' && e.id !== 'YB'), faces: [], angles: [], given: flat.given.slice(1, 3) }).figure;
  assert.equal(checkFigure(f).checks.some((c) => c.kind === 'ground'), false);
});

test('floor and upright lists must name real points and edges', () => {
  assert.match(sanitizeFigure({ ...mast(), ground: ['Q'] }).error, /unknown point "Q"/);
  assert.match(sanitizeFigure({ ...mast(), vertical: ['ZZ'] }).error, /unknown edge "ZZ"/);
});

test('mark-scheme steps are kept in order, marks are tidied, junk marks are dropped', () => {
  const f = sanitizeFigure({ ...mast(), solution: [
    { working: 'AY = 255.2 m', marks: 'm1a1', focus: ['AYB', 'nope'] },
    { working: 'angle = 50°', marks: 'B1 <b>', focus: [] },
    { working: '', marks: 'A1', focus: [] },
  ] }).figure;
  assert.deepEqual(f.solution.map((s) => s.marks), ['M1 A1', 'B1']);
  assert.deepEqual(f.solution[0].focus, ['AYB']);
});

test('the reply text shows the mark-scheme working before the checks', () => {
  const f = sanitizeFigure(mast()).figure;
  const text = figureDetails(f, checkFigure(f));
  const lines = text.split('\n');
  assert.equal(lines[0], 'Working (mark scheme):');
  assert.match(lines[1], /^1\. tan 10° = 45 \/ AY .* \[M1 A1\]$/);
  assert.ok(lines.findIndex((l) => l.startsWith('✓')) > 3);
  // Each step is also spoken while its triangle is highlighted.
  const beats = figureBeats(f, 'All checks match.', false);
  assert.ok(beats.some((b) => b.focus.includes('el') && /255\.2/.test(b.say)));
});

test('the prompt sets IGCSE / IAL mark-scheme conventions and the level floor', () => {
  assert.match(FIGURE_SYSTEM_PROMPT, /IGCSE/);
  assert.match(FIGURE_SYSTEM_PROMPT, /mark scheme/i);
  assert.match(FIGURE_SYSTEM_PROMPT, /3 significant figures/);
  assert.match(FIGURE_SYSTEM_PROMPT, /"ground"/);
  assert.match(FIGURE_SYSTEM_PROMPT, /"vertical"/);
});

test('display: a 45 m mast beside 2000 m of ground is stretched upwards so it can be seen; a cuboid is not', async () => {
  const { heightScale } = await scaleModule();
  const m = heightScale(sanitizeFigure(mast()).figure.points);
  assert.ok(m >= 5 && m <= 10, `scale ${m}`);
  assert.equal(Number.isInteger(m), true);
  const cube = [[0, 0, 0], [8, 0, 0], [8, 6, 0], [0, 6, 4]].map(([x, y, z], i) => ({ id: `P${i}`, x, y, z }));
  assert.equal(heightScale(cube), 1);
  assert.equal(heightScale([{ id: 'A', x: 0, y: 0, z: 0 }, { id: 'B', x: 5, y: 0, z: 0 }]), 1); // flat
});

test('display: the floor covers every point on the ground with a margin', async () => {
  const { floorRect } = await scaleModule();
  const f = sanitizeFigure(mast()).figure;
  const r = floorRect(f.points);
  for (const p of f.points) assert.ok(p.x > r.minX && p.x < r.maxX && p.y > r.minY && p.y < r.maxY, p.id);
  assert.equal(floorRect([{ id: 'A', x: 0, y: 0, z: 0 }, { id: 'B', x: 1, y: 0, z: 0 }]), null); // flat figure: the page is the floor
});

test('an angle named like its triangle (face XAY, angle XAY) is renamed, not rejected (it cost a repair call live)', () => {
  const f = mast();
  const r = sanitizeFigure({ ...f, angles: [...f.angles, { id: 'AXY', at: 'A', from: 'X', to: 'Y', label: '50°', right: false }] });
  assert.equal(r.ok, true, r.error);
  assert.ok(r.figure.angles.some((a) => a.id === 'ang_AXY'));
  assert.ok(r.figure.faces.some((x) => x.id === 'AXY'));
});

test('North lines are Rey\'s job: every point a bearing is measured from gets one, even if the model drew none', () => {
  const f = sanitizeFigure({ ...mast(), norths: [] }).figure;
  const at = f.norths.map((n) => n.at).sort();
  assert.deepEqual(at, ['A', 'X']); // bearing of Y from A (given) and of Y from X (the answer)
  assert.equal(new Set(f.norths.map((n) => n.id)).size, f.norths.length);
  // Even with no answer given, "bearing of Y from X" in the question puts one at X.
  const asked = sanitizeFigure({ ...mast(), norths: [], answers: [], asked: 'Find the bearing of Y from X.' }).figure;
  assert.ok(asked.norths.some((n) => n.at === 'X'));
});

test('the final answer is measured from the exact figure: right answers pass, wrong ones fail and get repaired', () => {
  const ok = checkFigure(sanitizeFigure(mast()).figure).checks.filter((c) => c.kind === 'answer');
  assert.equal(ok.length, 1);
  assert.equal(ok[0].ok, true, ok[0].detail);
  const wrong = checkFigure(sanitizeFigure({ ...mast(), answers: [{ kind: 'bearing', a: 'X', b: 'Y', c: '', value: 96.1, text: 'bearing of Y from X = 096.1°' }] }).figure);
  const a = wrong.checks.find((c) => c.kind === 'answer');
  assert.equal(a.ok, false);
  assert.match(a.detail, /the figure measures 083\.9°/);
  // Rounded to 3 s.f. is still right.
  const len = checkFigure(sanitizeFigure({ ...mast(), answers: [{ kind: 'length', a: 'X', b: 'Y', c: '', value: 1850, text: 'XY = 1850 m' }] }).figure);
  assert.equal(len.checks.find((c) => c.kind === 'answer').ok, true);
});

