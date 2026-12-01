'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { layoutHandwriting, placeHandwriting, writingToOverlay, cleanWriting, scriptRuns } = require('../src/main/handwriting');
const { parseTalkReply } = require('../src/main/talk-prompt');
const { Controller } = require('../src/main/controller');

const DISPLAY = { width: 1600, height: 900 };
const IMAGE = { width: 1366, height: 768 };
const inBox = (strokes, box) => strokes.flat().every(([x, y]) => x >= box.x - 0.5 && y >= box.y - 0.5 && x <= box.x + box.width + 0.5 && y <= box.y + box.height + 0.5);

test('every character a maths solution needs has pen strokes', () => {
  const text = 'AC^2 = 8² + 5² − 2(8)(5)cos 115° ≈ 11.1 km; √x, π, θ, α, β, Δ, ±, ×, ÷, ≠, ≤, ≥, →, ∞, ∠, △, ∴, ½';
  const r = layoutHandwriting(text, { size: 26 });
  assert.deepEqual(r.missing, []);
  assert.ok(r.strokes.length > 60);
  assert.ok(r.strokes.every((s) => s.length >= 2 && s.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))));
});

test('superscripts and subscripts: x^2, x^{n+1}, a_1, a_{12}, ² written raised', () => {
  assert.deepEqual(scriptRuns('x^2 + y^{n+1}'), [{ text: 'x', script: 0 }, { text: '2', script: 1 }, { text: ' + y', script: 0 }, { text: 'n+1', script: 1 }]);
  assert.deepEqual(scriptRuns('a_{12} = a_1'), [{ text: 'a', script: 0 }, { text: '12', script: -1 }, { text: ' = a', script: 0 }, { text: '1', script: -1 }]);
  assert.deepEqual(scriptRuns('AC²'), [{ text: 'AC', script: 0 }, { text: '2', script: 1 }]);
  assert.deepEqual(scriptRuns('x^-3'), [{ text: 'x', script: 0 }, { text: '-3', script: 1 }]);
  assert.deepEqual(scriptRuns('a ^ b'), [{ text: 'a ^ b', script: 0 }]); // a lone caret stays
  // A raised 2 sits above the baseline and is smaller than a normal 2.
  const normal = layoutHandwriting('2', { size: 30 });
  const raised = layoutHandwriting('x^2', { size: 30 });
  const top = (strokes) => Math.min(...strokes.flat().map((p) => p[1]));
  const lastHeight = (r) => { const ys = r.strokes.at(-1).map((p) => p[1]); return Math.max(...ys) - Math.min(...ys); };
  assert.ok(top(raised.strokes) < top(normal.strokes));
  assert.ok(lastHeight(raised) < lastHeight(normal) * 0.8);
});

test('line breaks, "\\n" from the model, and word wrap', () => {
  assert.equal(cleanWriting('a\\nb\r\nc\u0007'), 'a\nb\nc');
  assert.deepEqual(layoutHandwriting('one\ntwo', { size: 20 }).lines, ['one', 'two']);
  const wrapped = layoutHandwriting('the quick brown fox jumps over the lazy dog', { size: 20, maxWidth: 160 });
  assert.ok(wrapped.lines.length >= 3);
  assert.ok(wrapped.width <= 165, `width ${wrapped.width}`);
  assert.equal(layoutHandwriting('', { size: 20 }).strokes.length, 0);
});

test('the reply card shows written maths as plain text: AC², xⁿ⁺¹, a₁', () => {
  const { readableMaths } = require('../src/main/handwriting');
  assert.equal(readableMaths('AC^2 = 8^2 + 5^2'), 'AC² = 8² + 5²');
  assert.equal(readableMaths('x^{n+1} + a_1 + b_{12} + 10^-3'), 'xⁿ⁺¹ + a₁ + b₁₂ + 10⁻³');
  assert.equal(readableMaths('e^{iπ} and a ^ b'), 'e^{iπ} and a ^ b'); // no plain-text form: kept as typed
});

test('Rey writes on the screen only when asked to', () => {
  const { asksToWrite, withoutWriting } = require('../src/main/handwriting');
  // Including the owner's own phrasings from their history, which the first version missed.
  for (const q of ['Write it on screen', 'solve this and write the working on the screen', 'write down the formula',
    'can you write out the steps', 'write the answer on the diagram', 'handwrite it', 'write that on my screen',
    'Can you write it for me?', 'solve on screen', 'jot it down', 'answer this on the screen',
    'to write the correct word and also I ask Chajibichi to write this code within the context',
    "What's on my screen and this must be written across the screen."]) assert.ok(asksToWrite(q), q);
  for (const q of ['solve this', 'show me the steps', 'explain this diagram', 'how do I write a for loop in python',
    'what does this code write to the file', 'I need to write an essay, any tips?', 'label the hypotenuse',
    'show me what is wrong on the screen', 'How much is 8 bits?']) assert.ok(!asksToWrite(q), q);
  const reply = { speech: 'x', annotations: [{ kind: 'write', text: 'a' }, { kind: 'circle' }], beats: [{ say: 'a', marks: [{ kind: 'note', text: 'n' }, { kind: 'box' }], focus: [] }] };
  const plain = withoutWriting(reply);
  assert.deepEqual(plain.annotations.map((a) => a.kind), ['circle']);
  assert.deepEqual(plain.beats[0].marks.map((m) => m.kind), ['box']);
  assert.equal(reply.annotations.length, 2); // the original is untouched
});

test('a correction right after Rey wrote something is written too (the owner\'s session)', () => {
  const c = new Controller({ store: { settings: {}, contextHistory: [] }, ui: {}, log() {} });
  assert.equal(c.wantsWriting('the formal English definition actually.'), false); // nothing written yet: just speak
  c.lastWroteAt = Date.now() - 30000; // Rey wrote step notes half a minute ago
  assert.equal(c.wantsWriting('the formal English definition actually.'), true);
  assert.equal(c.wantsWriting('no, I meant the definition, not the steps of an example you showed before'), true);
  assert.equal(c.wantsWriting('ok thanks, now tell me why the CPSR has exactly four flags and what each of the four letters stands for in detail'), false);
  c.lastWroteAt = Date.now() - 4 * 60000; // too long ago to be a correction
  assert.equal(c.wantsWriting('the definition actually'), false);
});

test('a follow-up right after asking to write is written, even before Rey wrote anything (19:02 in the owner\'s session)', () => {
  const c = new Controller({ store: { settings: {}, contextHistory: [] }, ui: {}, log() {} });
  assert.equal(c.wantsWriting('the solution next to the existing solution on the screen.'), false); // out of the blue: no
  assert.equal(c.wantsWriting('Can you write it for me?'), true);
  assert.equal(c.wantsWriting('the solution next to the existing solution on the screen.'), true); // "Write" clipped off
  assert.equal(c.wantsWriting('like the solution next to it.'), true);
  // Asking for a diagram next is a new request: it must still draw, not write.
  assert.equal(c.wantsWriting('now draw a diagram to visualize that'), false);
  c.lastWroteAt = Date.now();
  assert.equal(c.wantsWriting('can you visualize it'), false);
  c.lastWroteAt = 0;
  c.lastWriteAskAt = Date.now() - 4 * 60000;
  assert.equal(c.wantsWriting('like the solution next to it.'), false);
});

test('when writing is off, the model is told how to offer it, not to explain internals', () => {
  const { buildTalkPrompt } = require('../src/main/talk-prompt');
  assert.match(buildTalkPrompt({ question: 'q' }), /say they can just say "write it on the screen". never talk about flags/);
});

test('the writing rules ask for the thing requested, in its own form (a definition is not steps)', () => {
  const { TALK_SYSTEM_PROMPT } = require('../src/main/talk-prompt');
  assert.match(TALK_SYSTEM_PROMPT, /a definition -> write the definition itself as full sentences/);
  assert.doesNotMatch(TALK_SYSTEM_PROMPT, /at most forty characters/); // the rule that turned a definition into steps
});

test('the talk prompt tells the model whether it may write', () => {
  const { buildTalkPrompt } = require('../src/main/talk-prompt');
  assert.match(buildTalkPrompt({ question: 'q', writing: true }), /asked you to write on the screen/);
  assert.match(buildTalkPrompt({ question: 'q' }), /did not ask you to write on the screen: no WRITE or NOTE/);
});

test('unknown characters are reported and drawn as ?, never crash', () => {
  const r = layoutHandwriting('x 日 y', { size: 20 });
  assert.deepEqual(r.missing, ['日']);
  assert.ok(r.strokes.length > 2);
});

test('the same text always looks the same (no shimmer on redraw)', () => {
  assert.deepEqual(layoutHandwriting('sin θ = 0.5', { size: 24 }), layoutHandwriting('sin θ = 0.5', { size: 24 }));
});

test('placement keeps writing on screen and shrinks a block too tall to fit', () => {
  const right = placeHandwriting({ text: 'near the right edge of the screen', x: 1590, y: 880, size: 26 }, DISPLAY);
  assert.ok(right.x + right.width <= DISPLAY.width - 12 + 0.5 && right.y + right.height <= DISPLAY.height - 12 + 0.5);
  assert.ok(inBox(right.strokes, { x: 0, y: 0, ...DISPLAY }));
  const tall = placeHandwriting({ text: Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n'), x: 0, y: 0, size: 26 }, DISPLAY);
  assert.ok(tall.size < 26 && tall.height <= DISPLAY.height - 24 + 0.5);
});

test('WRITE starts a card at its position; WRITE without one writes the next line below', () => {
  const r = parseTalkReply('first. [WRITE:683,384:AC^2 = 89 + 33.8] then. [WRITE:AC ≈ 11.1 km] [NOTE:100,200:north line]', IMAGE);
  assert.equal(r.spoken, 'first. then.');
  assert.deepEqual(r.marks.map((m) => m.kind), ['write', 'write', 'note']);
  const a = writingToOverlay(r.marks[0], { display: DISPLAY });
  assert.ok(Math.abs(a.item.x - 800) < 1 && Math.abs(a.item.y - 450) < 1, `${a.item.x},${a.item.y}`); // 683/1366 of 1600
  const b = writingToOverlay(r.marks[1], { display: DISPLAY, card: a.card });
  assert.equal(b.item.boardId, a.item.boardId); // same paper card
  assert.equal(b.item.x, a.item.x);
  assert.ok(b.item.y >= a.item.y + a.item.height); // underneath, not on top
  const n = writingToOverlay(r.marks[2], { display: DISPLAY, card: b.card });
  assert.equal(n.item.style, 'note');
  assert.equal(n.card, b.card); // a note doesn't move the card's next line
});

test('writing maps through a selected region like every other mark', () => {
  const region = { x: 200, y: 100, width: 400, height: 300 };
  const { item } = writingToOverlay({ kind: 'write', text: 'x = 2', x: 0.5, y: 0.5, w: 0 }, { display: DISPLAY, region });
  assert.ok(Math.abs(item.x - 400) < 1 && Math.abs(item.y - 250) < 1);
});

test('WRITE parsing: no screenshot -> continues a card; NOTE needs a position; limits hold', () => {
  const none = parseTalkReply('ok. [WRITE:120,40:x = 5] [NOTE:1,2:hi] [NOTE:hi]', null);
  assert.deepEqual(none.marks.map((m) => [m.kind, m.x, m.text]), [['write', null, 'x = 5']]);
  const many = parseTalkReply(Array.from({ length: 30 }, (_, i) => `[WRITE:line ${i}]`).join(' '), IMAGE);
  assert.equal(many.marks.length, 14);
  // Writing doesn't use up the six on-screen marks.
  const mixed = parseTalkReply(`${'[WRITE:a] '.repeat(5)}${'[CIRCLE:10,10,5,5:x] '.repeat(8)}`, IMAGE);
  assert.equal(mixed.marks.filter((m) => m.kind === 'circle').length, 6);
  assert.equal(parseTalkReply('[WRITE:]', IMAGE).marks.length, 0);
});

test('controller: written lines go to the overlay as one growing card and stay up', () => {
  const sent = [];
  const ui = { overlay: (ch, p) => sent.push([ch, p]), coverDisplay() {} };
  const c = new Controller({ store: { settings: {} }, ui, log() {} });
  const session = { display: { bounds: { x: 0, y: 0, ...DISPLAY } }, region: null };
  const r = parseTalkReply('[WRITE:100,100:y = 2x + 1] [WRITE:y = 7] [CIRCLE:300,300,40,40:here]', IMAGE);
  c.drawMarks(session, r.marks.slice(0, 1));
  c.drawMarks(session, r.marks.slice(1));
  const items = sent.flatMap(([, p]) => p.items);
  assert.deepEqual(items.map((i) => i.kind), ['write', 'write', 'circle']);
  assert.equal(items[0].boardId, items[1].boardId);
  assert.ok(sent.every(([ch, p]) => ch === 'draw' && p.append && p.ttlMs >= 5 * 60 * 1000));
});

test('unicode super/subscripts and ellipses are written, not replaced by "?"', () => {
  const text = cleanWriting('x⁻¹ + a₀ + b₁₂ ⋯ = 5…');
  assert.equal(text, 'x⁻¹ + a₀ + b₁₂ ... = 5...');
  assert.deepEqual(layoutHandwriting(text, { size: 26, maxWidth: 900 }).missing, []);
  assert.deepEqual(scriptRuns('x⁻¹a₀'), [{ text: 'x', script: 0 }, { text: '-1', script: 1 }, { text: 'a', script: 0 }, { text: '0', script: -1 }]);
});
