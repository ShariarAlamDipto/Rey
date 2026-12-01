'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTalkReply, takeSentences, talkImageSize } = require('../src/main/talk-prompt');

const IMG = { width: 1366, height: 768 };

test('POINT tags become normalised points and are removed from speech', () => {
  const r = parseTalkReply('the save button is up top. [POINT:683,384:save] click it.', IMG);
  assert.equal(r.spoken, 'the save button is up top. click it.');
  assert.deepEqual(r.points.map((p) => [p.x, p.y, p.label]), [[0.5, 0.5, 'save']]);
  // `at` is a position in the spoken text: straight after the sentence the tag follows.
  assert.equal(r.points[0].at, 'the save button is up top.'.length);
});

test('every mark belongs to the sentence it follows, however many tags came before', () => {
  const raw = 'First thing. [CIRCLE:100,100,50,20:a] Second thing. [CIRCLE:200,100,50,20:b] Third thing. [CIRCLE:300,100,50,20:c] Fourth thing. [CIRCLE:400,100,50,20:d] Fifth thing. [CIRCLE:500,100,50,20:e] Done now.';
  const r = parseTalkReply(raw, IMG);
  const { sentences } = takeSentences(`${r.spoken} `);
  let end = 0;
  sentences.slice(0, 5).forEach((s, i) => {
    end = r.spoken.indexOf(s, end) + s.length;
    assert.equal(r.marks[i].at, end, `mark ${r.marks[i].label} sits at the end of "${s}"`);
  });
});

test('POINT:none, clamping, max four points, bad tags ignored', () => {
  const r = parseTalkReply('a [POINT:none] b [POINT:99999,-5:far] c [POINT:1,1:x] [POINT:2,2:y] [POINT:3,3:z] [POINT:4,4:w] [POINT:abc]', IMG);
  assert.equal(r.points.length, 4);
  assert.deepEqual([r.points[0].x, r.points[0].y], [1, 0]);
  assert.ok(!r.spoken.includes('['));
});

test('DRAW and TASK tags', () => {
  const r = parseTalkReply("sure, let me sketch a cube for you. [DRAW]", IMG);
  assert.equal(r.draw, true);
  assert.equal(r.spoken, 'sure, let me sketch a cube for you.');
  const t = parseTalkReply("on it. [TASK:open notepad and type hello]", IMG);
  assert.equal(t.task, 'open notepad and type hello');
  assert.equal(t.spoken, 'on it.');
});

test('a half-written tag at the end of a stream chunk is hidden from speech', () => {
  assert.equal(parseTalkReply('look here [POI', IMG).spoken, 'look here');
  assert.equal(parseTalkReply('look here [POINT:12,3', IMG).spoken, 'look here');
});

test('streaming sentence splitter keeps the unfinished tail', () => {
  const a = takeSentences('Hello there! This is Rey. And this is not do');
  assert.deepEqual(a.sentences, ['Hello there!', 'This is Rey.']);
  assert.equal(a.rest, 'And this is not do');
  assert.deepEqual(takeSentences('no end yet').sentences, []);
  assert.deepEqual(takeSentences('Wait... what? ').sentences, ['Wait...', 'what?']);
});

test('screenshot size follows the display aspect ratio', () => {
  assert.deepEqual(talkImageSize({ width: 1920, height: 1080 }), { width: 1366, height: 768 });
  assert.deepEqual(talkImageSize({ width: 2560, height: 1600 }), { width: 1280, height: 800 });
  assert.deepEqual(talkImageSize({ width: 1024, height: 768 }), { width: 1024, height: 768 });
});

test('simple 2D shapes become exact outlines in the middle of the screen', () => {
  const { isScreenDrawable, toScreenOutlines } = require('../src/main/screen-shapes');
  const { compileShapeRequest } = require('../src/main/shape-request');
  const tri = compileShapeRequest('draw me a triangle').visual;
  assert.equal(isScreenDrawable(tri), true);
  const [t] = toScreenOutlines(tri, { width: 1920, height: 1080 });
  assert.equal(t.kind, 'shape');
  assert.equal(t.points.length, 3);
  const side = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const [a, b, c] = t.points;
  // Equilateral on screen (within rounding), centred on the display.
  assert.ok(Math.abs(side(a, b) - side(b, c)) < 3 && Math.abs(side(b, c) - side(c, a)) < 3, JSON.stringify(t.points));
  assert.ok(Math.abs(t.cx - 960) < 2 && Math.abs(t.cy - 540) < 2);
  const sq = toScreenOutlines(compileShapeRequest('draw a square').visual, { width: 1920, height: 1080 })[0];
  assert.ok(Math.abs(side(sq.points[0], sq.points[1]) - side(sq.points[1], sq.points[2])) < 2, 'square sides equal');
  assert.equal(isScreenDrawable(compileShapeRequest('draw me a cone').visual), false, '3D stays in the card');
});

test('conversational lead-ins still reach the exact local shape compiler', () => {
  const { compileShapeRequest } = require('../src/main/shape-request');
  for (const q of ['Okay, draw me a triangle.', 'can you draw a red triangle', 'hey rey, please draw a square', 'Ok so draw a circle please']) {
    assert.ok(compileShapeRequest(q), q);
  }
  assert.equal(compileShapeRequest('can you draw this shape'), null, 'screen-referencing requests still go to Claude');
});
