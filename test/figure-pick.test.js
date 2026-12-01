'use strict';
// Clicking inside a figure: the nearest point or line on screen wins over the face in front of it.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { wantsFigure } = require('../src/main/figure-request');

const pick = () => import(pathToFileURL(path.resolve(__dirname, '../src/renderer/common/figure-pick.mjs')).href);

const items = [
  { id: 'A', kind: 'point', at: { x: 100, y: 100 } },
  { id: 'G', kind: 'point', at: { x: 300, y: 40 } },
  { id: 'AG', kind: 'edge', a: { x: 100, y: 100 }, b: { x: 300, y: 40 } },
  { id: 'AB', kind: 'edge', a: { x: 100, y: 100 }, b: { x: 300, y: 100 } },
  { id: 'th', kind: 'angle', at: { x: 140, y: 92 } },
];

test('a click near a corner picks the corner, even though edges meet there', async () => {
  const { pickOnScreen } = await pick();
  assert.equal(pickOnScreen(items, 108, 104), 'A');
});

test('a click a few pixels off an inside diagonal picks the diagonal', async () => {
  const { pickOnScreen } = await pick();
  assert.equal(pickOnScreen(items, 200, 75), 'AG'); // the line is at y = 70 there
  assert.equal(pickOnScreen(items, 220, 104), 'AB');
});

test('angle marks are clickable; empty space picks nothing (the face fallback decides)', async () => {
  const { pickOnScreen } = await pick();
  assert.equal(pickOnScreen(items, 141, 90), 'th');
  assert.equal(pickOnScreen(items, 200, 300), null);
});

test('"write it on the screen" while a figure is open is handwriting, not another figure', () => {
  assert.equal(wantsFigure('write on the screen all the steps of A and B', { hasImage: true, figureOpen: true, writing: true }), false);
  assert.equal(wantsFigure('now draw the diagonal AG', { hasImage: true, figureOpen: true, writing: false }), true);
});

test('in a crowded corner, a click right on a short edge or an angle mark picks it, not the corner beside it', async () => {
  const { pickOnScreen } = await pick();
  const crowd = [
    { id: 'A', kind: 'point', at: { x: 0, y: 0 } },
    { id: 'Y', kind: 'point', at: { x: -20, y: -6 } },
    { id: 'AB', kind: 'edge', a: { x: 0, y: 0 }, b: { x: 0, y: -24 } },
    { id: 'el', kind: 'angle', at: { x: -10, y: -6 } },
  ];
  assert.equal(pickOnScreen(crowd, 0, -10), 'AB');
  assert.equal(pickOnScreen(crowd, -10, -6), 'el');
  assert.equal(pickOnScreen(crowd, 1, 1), 'A');
});

test('controller: with a 3D figure open, "write all the steps on the screen" is written on screen (owner, 13:23)', async () => {
  const { Controller } = require('../src/main/controller');
  const routed = [];
  const c = new Controller({ store: { settings: { provider: 'claude' }, contextHistory: [] }, ui: {}, log() {} });
  Object.assign(c, {
    session: { image: Buffer.from('x'), at: Date.now() }, visualOpen: true,
    currentVisual: () => ({ kind: 'figure' }), screenContext() {}, openDirect: async () => false, prepareConversation: async () => true,
    figureAsk: async () => routed.push('figure'), talkAsk: async () => routed.push('write/talk'), ask: async () => routed.push('ask'),
  });
  await c.respond('No, I actually meant you should write on the screen. Write all the steps of A and all the steps of B on screen.', { spoken: true });
  c.lastWriteAskAt = 0; c.lastWroteAt = 0; // later, a fresh question about the figure
  await c.respond('now show the diagonal AG', { spoken: true });
  assert.deepEqual(routed, ['write/talk', 'figure']);
});
