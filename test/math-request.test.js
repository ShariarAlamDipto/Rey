'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { wantsMath, wantsPdf, refersToPrevious } = require('../src/main/math/math-request');

const noImage = { hasImage: false };
const image = { hasImage: true };

test('maths requests go to the solver', () => {
  for (const q of ['solve 2x^2 - 5x - 3 = 0', 'differentiate x^3 sin x', 'factorise 6x^2 + x - 2',
    'what is the probability of two sixes', 'expand (x+3)(x-4)', 'integrate 3x^2 from 0 to 2',
    'find the bearing of B from A', 'whats 15% of 240', 'IAL P3 question on logarithms', '3x + 7 = 22']) {
    assert.ok(wantsMath(q, noImage), q);
  }
});

test('screen questions need an explicit solving word', () => {
  assert.ok(wantsMath('can you solve this', image));
  assert.ok(wantsMath('answer question 4', image));
  assert.ok(wantsMath('how do I do this question', image));
  assert.strictEqual(wantsMath('what does this button do', image), false);
});

test('drawing, visuals and desktop actions are not solving', () => {
  for (const q of ['draw a graph of y = x^2', 'make this triangle 3d', 'open calculator', 'search google for quadratic formula',
    'write it on the screen', 'what is the weather today', 'summarise this article']) {
    assert.strictEqual(wantsMath(q, image), false, q);
  }
});

test('PDF requests', () => {
  assert.ok(wantsPdf('make it a PDF'));
  assert.ok(wantsPdf('give me a printable version'));
  assert.ok(wantsPdf('create a pdf of notes on vectors'));
  assert.strictEqual(wantsPdf('explain pdfs of random variables? no'), false);
});

test('a PDF of the previous answer vs new content', () => {
  assert.ok(refersToPrevious('make that a pdf'));
  assert.ok(refersToPrevious('save the solution as a PDF'));
  assert.strictEqual(refersToPrevious('make a pdf solving 2x + 3 = 9'), false);
  assert.strictEqual(refersToPrevious('create a pdf worksheet on simultaneous equations for my class'), false);
});
