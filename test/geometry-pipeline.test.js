'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { validProfile, geometryRevision, triangleBudget } = require('../src/shared/geometry-contract');
const { compileRecipeRequest } = require('../src/main/recipe-request');
const { sanitizeVisual, summarizeVisual } = require('../src/main/visual-schema');
const { sanitizeObservation } = require('../src/main/observation-schema');
const { decodePng } = require('../src/main/media-limits');
const { isTrustedFrame, pageUrl } = require('../src/main/trusted-frame');
const { mergeSettings, DEFAULT_SETTINGS } = require('../src/main/store');
const { buildProviderEnv } = require('../src/main/cli-env');
const load = (file) => import(pathToFileURL(path.resolve(__dirname, '../src/renderer', file)).href);
const outline = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, `${a} != ${b}`);

test('polygon contract rejects crossings, zero area, touching/outside/overlapping holes and excessive vertices', () => {
  assert.equal(validProfile(outline, [[[-0.1, -0.1], [0.1, -0.1], [0, 0.1]]]), true);
  assert.equal(validProfile([[-0.5, -0.5], [0.5, 0.5], [-0.5, 0.5], [0.5, -0.5]]), false);
  assert.equal(validProfile([[0, 0], [0.1, 0], [0.2, 0]]), false);
  const edgeHole = [[0.4, 0.1], [0.5, 0.1], [0.45, 0.2]];
  assert.equal(validProfile(outline, [edgeHole]), false);
  const hole = [[-0.1, -0.1], [0.1, -0.1], [0, 0.1]];
  assert.equal(validProfile(outline, [hole, hole]), false);
  assert.equal(validProfile(Array.from({ length: 257 }, () => [0, 0])), false);
});

test('local recipes represent a real hole and a right triangle, without accepting contextual constraints', () => {
  const p = compileRecipeRequest('Draw a rotatable plate with a centered circular hole');
  assert.equal(p.task, '');
  assert.equal(p.visual.objects[0].shape, 'extrusion');
  assert.equal(p.visual.objects[0].holes[0].length, 64);
  const t = compileRecipeRequest('Draw a right triangle');
  assert.equal(t.visual.kind, 'diagram');
  near(t.visual.objects[0].w * 1000, t.visual.objects[0].h * 700);
  for (const q of ['Draw a plate with a hole like the screen', 'Draw a plate with a hole 5 cm wide', 'Draw a right triangle from this diagram']) assert.equal(compileRecipeRequest(q), null);
});

test('ray through hole misses solid; ray through plate face hits actual extrusion', async () => {
  const THREE = await import('three');
  const { buildPart, disposeModel } = await load('common/scene-builder.js');
  const p = compileRecipeRequest('Draw a plate with a hole').visual.objects[0];
  const mesh = buildPart(p);
  mesh.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 2), new THREE.Vector3(0, 0, -1));
  assert.equal(ray.intersectObject(mesh).length, 0, 'a painted dark disk would incorrectly hit here');
  ray.ray.origin.set(0.75, 0, 2);
  assert.ok(ray.intersectObject(mesh).length > 0);
  disposeModel(mesh);
});

test('endpoint-defined rod spans its actual endpoints', async () => {
  const { buildPart, disposeModel } = await load('common/scene-builder.js');
  const part = { id: 'rod', shape: 'segment', start: [0, 0, 0], end: [0, 2, 0], x: 0, y: 0, z: 0, w: 0.1, h: 1, d: 1, rx: 0, ry: 0, rz: 0, color: '#60a5fa', animate: 'none', label: '' };
  const mesh = buildPart(part);
  mesh.geometry.computeBoundingBox();
  near(mesh.geometry.boundingBox.min.y, 0);
  near(mesh.geometry.boundingBox.max.y, 2);
  disposeModel(mesh);
});

test('scene rejects duplicate IDs, out-of-range dimensions and unsatisfied required constraints', () => {
  const part = compileRecipeRequest('Draw a plate with a hole').visual.objects[0];
  assert.equal(sanitizeVisual({ kind: '3d', objects: [part, part] }), null);
  assert.equal(sanitizeVisual({ kind: '3d', objects: [{ ...part, w: 100 }] }), null);
  const scene = { kind: '3d', objects: [part, { ...part, id: 'other', w: 3 }], constraints: [{ kind: 'equalWidth', a: part.id, b: 'other' }] };
  assert.equal(sanitizeVisual(scene), null);
  scene.objects[1].w = part.w;
  assert.equal(sanitizeVisual(scene).quality.constraintCount, 1);
});

test('geometry revision ignores color and ordering but changes for holes/dimensions; summary retains precision', () => {
  const part = compileRecipeRequest('Draw a plate with a hole').visual.objects[0];
  const other = { ...part, id: 'other', w: 1.123456789 };
  assert.equal(geometryRevision([part, other]), geometryRevision([{ ...other, color: '#ffffff' }, part]));
  assert.notEqual(geometryRevision([part]), geometryRevision([{ ...part, holes: [] }]));
  const v = sanitizeVisual({ kind: '3d', objects: [other] });
  assert.equal(JSON.parse(summarizeVisual(v)).objects[0][7], other.w);
  assert.ok(triangleBudget([part]) < 100000);
});

test('new profile and stable mesh ink attachment survive project round trip', async () => {
  const { serializeProject, validateProject } = await load('studio/project.js');
  const visual = compileRecipeRequest('Draw a plate with a hole').visual;
  const stroke = { id: 'ink_1', meshId: 'plate#0', color: '#ffffff', size: 2, opacity: 1, usePressure: false, segments: [[[0.8, 0, 0.125, 0, 0, 1, 0.5]]] };
  const data = JSON.parse(serializeProject({ shape: 'box', color: '#ffffff', rotation: [0, 0, 0], camera: { target: [0, 0, 0], radius: 5, phi: 1, theta: 1 }, strokes: [stroke], sceneObjects: visual.objects }));
  const checked = validateProject(data);
  assert.equal(checked.ok, true);
  assert.equal(checked.project.staleInk, false);
  assert.equal(checked.project.strokes[0].meshId, 'plate#0');
  data.scene.objects[0].holes = [];
  assert.equal(validateProject(data).project.staleInk, true);
});

test('source evidence bounds and entity/part/relationship references are locally checked', () => {
  const visual = compileRecipeRequest('Draw a plate with a hole').visual;
  const raw = { status: 'observed', entities: [{ id: 'source', label: 'Plate', bounds: [0.1, 0.1, 0.5, 0.5], parts: ['plate'] }], relations: [], unknowns: ['Depth is inferred.'] };
  assert.equal(sanitizeObservation(raw, visual).ok, true);
  assert.equal(sanitizeObservation({ ...raw, relations: [{ from: 'source', to: 'missing', kind: 'connected' }] }, visual).ok, false);
  assert.equal(sanitizeObservation({ ...raw, entities: [{ ...raw.entities[0], bounds: [0.9, 0.1, 0.5, 0.5] }] }, visual).ok, false);
  assert.equal(sanitizeObservation({ ...raw, entities: [{ ...raw.entities[0], parts: ['missing'] }] }, visual).ok, false);
});

test('PNG bounds reject oversized dimensions before native decoding', () => {
  const header = Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(header);
  header.writeUInt32BE(13, 8); header.write('IHDR', 12, 'ascii');
  header.writeUInt32BE(100, 16); header.writeUInt32BE(100, 20);
  const url = () => 'data:image/png;base64,' + header.toString('base64');
  assert.equal(decodePng(url()).width, 100); // Header validation only; decoder still validates PNG contents.
  header.writeUInt32BE(0xffffffff, 16);
  assert.equal(decodePng(url()), null);
  assert.equal(decodePng('data:image/png;base64,!!!!'), null);
});

test('IPC trusts only the exact page and top-level frame', () => {
  const mainFrame = { url: pageUrl('studio/studio.html') };
  const wc = { mainFrame, getURL: () => mainFrame.url };
  const win = { isDestroyed: () => false, webContents: wc };
  assert.equal(isTrustedFrame({ sender: wc, senderFrame: mainFrame }, win, 'studio/studio.html'), true);
  assert.equal(isTrustedFrame({ sender: wc, senderFrame: { url: mainFrame.url } }, win, 'studio/studio.html'), false);
  assert.equal(isTrustedFrame({ sender: wc, senderFrame: mainFrame }, win, 'card/card.html'), false);
});

test('config rejects prototype keys and disabling fixed confirmation; child env drops loader injection', () => {
  const merged = mergeSettings(DEFAULT_SETTINGS, JSON.parse('{"__proto__":{"polluted":true},"confirmTasks":false}'));
  assert.ok(merged.rejected.includes('__proto__'));
  assert.ok(merged.rejected.includes('confirmTasks'));
  assert.equal(merged.settings.confirmTasks, true);
  const { env } = buildProviderEnv({ PATH: 'dummy', NODE_OPTIONS: '--require=untrusted', NODE_PATH: 'untrusted', UNRELATED_SECRET: 'dummy' });
  assert.deepEqual(env, { PATH: 'dummy' });
});

test('invalid Codex requests are denied; driving is ask-first with validated provider requests', async () => {
  const { askNextAction, askProvider } = require('../src/main/providers');
  const { askCodex } = require('../src/main/providers/codex');
  const { POLICY } = require('../src/main/safety-policy');
  assert.equal((await askCodex({})).ok, false);
  assert.equal((await askProvider({ provider: 'codex', question: 'Explain this', settings: {} })).ok, false);
  // Driving is enabled by the owner but never starts on its own.
  assert.equal(POLICY.desktopDriving, true);
  assert.equal(POLICY.automaticTaskStart, false);
  assert.equal(POLICY.codexInference, true);
  // Missing goals and unknown providers are refused before any inference call.
  assert.equal((await askNextAction({ provider: 'codex' })).ok, false);
  assert.equal((await askNextAction({})).ok, false);
  // A task is only offered: no countdown, even with confirmation switched off.
  const { Controller } = require('../src/main/controller');
  const states = [];
  const c = new Controller({ store: { settings: {} }, ui: { island: (ch, p) => states.push(p && p.state) } });
  c.startCountdown = () => { throw new Error('must never auto-start'); };
  c.offerTask({ confirmTasks: false });
  assert.deepEqual(states, ['idle']);
});

test('controller sends literal geometry directly to structured/local path, preserving fast ordinary talk', async () => {
  const { Controller } = require('../src/main/controller');
  const c = new Controller({ store: { settings: { provider: 'claude', fastTalk: true } } });
  c.ask = async () => 'geometry'; c.talkAsk = async () => 'talk';
  assert.equal(await c.respond('Draw a triangle and square', {}), 'geometry');
  assert.equal(await c.respond('Draw a plate with a hole', {}), 'geometry');
  assert.equal(await c.respond('Hello', {}), 'talk');
  c.session = { image: Buffer.from('dummy') };
  // Screen explanations and marks go to the fast path, which draws in screenshot pixels.
  assert.equal(await c.respond('Explain this concept', {}), 'talk');
  assert.equal(await c.respond('circle the save button', {}), 'talk');
  assert.equal(await c.respond('draw an arrow to that menu', {}), 'talk');
  assert.equal(await c.respond('draw me a desk lamp', {}), 'geometry');
  assert.equal(await c.respond('make a diagram of this process', {}), 'geometry');
  // Asking for handwriting goes to the talk path, which writes on the screen (maths to write goes
  // to the checked solver instead: see math-board-flow.test.js).
  assert.equal(await c.respond('write the labels on the diagram', {}), 'talk');
  assert.equal(await c.respond('write down the formula', {}), 'talk');
});
