'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { aboutTheScreen } = require('../src/main/controller');

const REGION = { region: { x: 0, y: 0, width: 10, height: 10 } };
const WHOLE = { region: null };

test('a new drawing needs no screen evidence, even with a region selected (the owner\'s "draw me a triangle")', () => {
  for (const q of ['Okay, draw me a triangle.', 'right angle triangle please, draw a right triangle', 'draw a graph of y = x^2',
    'make a 3d model of a cube', 'sketch a desk lamp', 'plot the graph of sin x']) {
    assert.equal(aboutTheScreen(q, REGION), false, `region: ${q}`);
    assert.equal(aboutTheScreen(q, WHOLE), false, q);
  }
});

test('anything pointing at the screen still needs evidence', () => {
  for (const q of ['draw a box around the save button', 'draw an arrow to that menu', 'make a diagram of this process',
    'draw a 3d version of this', 'circle the error', 'explain this code', 'draw a triangle on the diagram',
    'sketch that in 3d', 'draw a line next to the label']) assert.equal(aboutTheScreen(q, WHOLE), true, q);
  // A selected region is the source for anything that isn't a new drawing.
  for (const q of ['what is this', 'explain', 'make it 3d']) assert.equal(aboutTheScreen(q, REGION), true, q);
});
