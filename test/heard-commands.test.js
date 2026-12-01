'use strict';
// Real spoken commands from the owner's log (2026-11-02/03) that Rey misheard or misrouted.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanTranscript, correctHeard } = require('../src/main/transcript');
const { asksToWrite } = require('../src/main/handwriting');
const { wantsMath } = require('../src/main/math/math-request');

test('the wake word and known mishearings are corrected before the request is routed', () => {
  assert.equal(correctHeard('Hey Ray, so can you do the integration again for me?'), 'So can you do the integration again for me?');
  assert.equal(correctHeard('Ray can you spot the mistake in this calculation?'), 'Can you spot the mistake in this calculation?');
  assert.equal(correctHeard('rey solve this on screen each one'), 'Solve this on screen each one');
  assert.equal(correctHeard('Can you do the working on the script?'), 'Can you do the working on the screen?');
  assert.equal(correctHeard('write the solution of question for on the screen'), 'write the solution of question 4 on the screen');
  assert.equal(cleanTranscript('Hey Rew!').rejected, 'noise'); // only the name: no request is made
});

test('ordinary words that look like the mishearings are left alone', () => {
  for (const q of ['Ray diagram for this lens please', 'Re-solve this question', 'Can I ask a question for you?', 'Hey, can you run YouTube?', 'Is the script on the screen running?']) {
    assert.equal(correctHeard(q), q);
  }
});

test('the ways the owner asks for working on the screen are all writing requests', () => {
  for (const q of ['Alright, the solution on the screen for this.', 'Can you do the working on the screen?', 'The answer to 5 2 is 206. Do your working on screen.',
    'Can you solve the part C on the screen?', 'Write the solution of this on the screen', 'Yes, can we write it down on the screen step by step?']) {
    assert.ok(asksToWrite(q), q);
  }
});

test('questions about the owner\'s own working are not requests to write', () => {
  for (const q of ['Okay, look at my second screen and see if the working is right or not.', 'Is my working on the screen correct?', 'Can you spot the mistake in this calculation?']) {
    assert.equal(asksToWrite(q), false, q);
  }
});

test('"the solution of this / question 4" with a screenshot goes to the maths solver', () => {
  assert.ok(wantsMath('Write the solution of this on the screen', { hasImage: true }));
  assert.ok(wantsMath('Alright, the solution on the screen for this.', { hasImage: true }));
  assert.ok(wantsMath('Write the solution of question 4 on the screen', { hasImage: true }));
  assert.equal(wantsMath('Write the solution of this on the screen', { hasImage: false }), false);
  assert.ok(wantsMath('show me the steps for this geometry question', { hasImage: true })); // checked working, not a free-form reply
});
