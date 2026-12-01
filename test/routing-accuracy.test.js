'use strict';
// Requests from the owner's own history (2026-11) that went down the wrong path: a wasted
// solver call, web search switched on by an everyday word, a PDF made for a question about a
// PDF, or writing on the screen that was only spoken.
const test = require('node:test');
const assert = require('node:assert/strict');
const { wantsMath, wantsPdf } = require('../src/main/math/math-request');
const { wantsSearch } = require('../src/main/web-search');
const { asksToWrite } = require('../src/main/handwriting');
const { Conversation, EARLY_COMPACTION_MARGIN } = require('../src/main/conversation');

const image = { hasImage: true };

test('digits beside ordinary letters, hex and register names are not algebra', () => {
  for (const q of ['is the 4 a 32 bit offset, or a 4 byte offset why is it 4', '3 F',
    'So I understood the previous example that the R2M will be overwritten. Can you explain?',
    'why are we using 0x3F here', 'record it in 4k']) assert.equal(wantsMath(q, image), false, q);
  for (const q of ['3x + 7 = 22', 'what is 4a times 2b', 'how was the e^4x replaced', 'But 20-8 should be 12']) assert.equal(wantsMath(q, image), true, q);
});

test('something that "is working" is not a student\'s working, and desktop errands are not maths', () => {
  assert.equal(wantsMath('standing how BL and BXLR is working and we\'ll explain it to me on the screen.', image), false);
  assert.equal(wantsMath('Right, pull up the IAL P1 and P2 paper and load them on my OneNote app.', image), false);
  assert.equal(wantsMath('Can you complete it for me?', image), false); // a bare "complete it" names no maths
  for (const q of ['find the volume of my music', 'what is the area code for London', 'what is the length of this video',
    'set resolution to 720p', 'it costs 5p', 'do 2 on the list']) assert.equal(wantsMath(q, image), false, q);
  assert.equal(wantsMath('find the area of the quadrilateral', { hasImage: false }), false); // nothing on screen to measure
  assert.equal(wantsSearch('find me the bug with any references to foo'), false);
});

test('maths asked for in the owner\'s words reaches the checked solver', () => {
  for (const q of ['Hey Ray, so can you do the integration again for me?', 'what is the integration of coty',
    'Can you use the shoelace method to find the area of the quadrilateral?', 'complete part a on screen', 'on screen complete a',
    'write on screen the entire working solution', 'The answer to 5 2 is 206. Do your working on screen.',
    'Give all the working and all the proper lines.', 'Can you do the working on the screen?']) assert.equal(wantsMath(q, image), true, q);
  // Checking the student's own working is not a request for a new solution.
  assert.equal(wantsMath('look at my second screen and see if your working is right or not', image), false);
});

test('completing or breaking something down on the screen is a request to write', () => {
  for (const q of ['complete part a on screen', 'on screen complete a', 'break down in details on screen', 'finish question 4 on my screen']) assert.equal(asksToWrite(q), true, q);
  for (const q of ['what do I do on this screen', 'is this complete', 'show me what is wrong on the screen']) assert.equal(asksToWrite(q), false, q);
});

test('everyday words do not switch web search on', () => {
  for (const q of ['is it right now', 'You should be able to see the second screen right now.', 'No check, look at the board right now.',
    'and the corrected version.', 'They move their horses. What can I pay right now?', 'what does the source register hold',
    'what is pass by reference', 'what does this cost function do', 'is my score right']) assert.equal(wantsSearch(q), false, q);
  for (const q of ['what is the latest version of python', 'what is the current version of node', 'what is the price of bitcoin',
    'how much does a raspberry pi cost', 'find sources for this claim', 'what is the weather today']) assert.equal(wantsSearch(q), true, q);
});

test('a question about an existing PDF does not make a new one', () => {
  for (const q of ['Position this PDF on the note note correctly according to the A4 size, you will see here the left margin is not full',
    'FIx my one notes, PDF export so that it is exactly matching A4 size curently the left side is cut', 'why is my pdf blurry']) assert.equal(wantsPdf(q), false, q);
  for (const q of ['make it a PDF', 'save the solution as a PDF', 'PDF notes on vectors', 'give me a printable version',
    'turn that into a pdf', 'I want a pdf of the working']) assert.equal(wantsPdf(q), true, q);
});

test('turns of the owner\'s usual size need a summary call about once in six replies, not every third', async () => {
  const memory = new Conversation();
  let calls = 0;
  const summarize = async () => { calls += 1; return 's'.repeat(3500); };
  for (let i = 0; i < 60; i++) {
    memory.add({ kind: 'ask', question: 'q'.repeat(60), answer: 'a'.repeat(600) });
    if (memory.needsCompaction(EARLY_COMPACTION_MARGIN)) await memory.prepare({ summarize, margin: EARLY_COMPACTION_MARGIN });
  }
  assert.ok(calls <= 10, `${calls} summary calls for 60 replies`);
  // Background compaction still leaves the conversation under its early threshold.
  assert.equal(memory.needsCompaction(EARLY_COMPACTION_MARGIN), false);
  // What is kept word for word is still several recent turns.
  assert.ok(memory.turns.length - memory.through >= 5, `${memory.turns.length - memory.through} recent turns kept verbatim`);
});
