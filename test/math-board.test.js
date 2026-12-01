'use strict';
// Writing a checked solution on the screen: LaTeX becomes pen-font text, one line per step,
// wrong lines in red with a cross, each line shown while Rey explains it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { texToHandwriting: hand, texToSpeech: speak, boardBeats } = require('../src/main/math/board');
const { checkSolution } = require('../src/main/math/checks');

test('LaTeX working becomes the pen font\'s plain maths', () => {
  assert.equal(hand('$\\frac{x}{2} + 3 = 11$'), 'x/2 + 3 = 11');
  assert.equal(hand('$x = \\frac{5 \\pm \\sqrt{13}}{2}$'), 'x = (5 ± √13)/2');
  assert.equal(hand('$AC^2 = 5^2 + 8^2 - 2(5)(8)\\cos 100^{\\circ}$'), 'AC^2 = 5^2 + 8^2 - 2(5)(8)cos 100°');
  assert.equal(hand('$\\left(x+1\\right)^{2}$'), '(x+1)^2');
  assert.equal(hand('$\\text{Area} = \\pi r^2 \\approx 12.6\\text{ cm}^2$'), 'Area = π r^2 ≈ 12.6 cm^2');
  assert.equal(hand('$e^{2x+1}$ and $\\log_{3} 9 = 2$'), 'e^{2x+1} and log_3 9 = 2');
  assert.equal(hand('$\\sqrt[3]{27} = 3$'), '^3√27 = 3');
  assert.equal(hand('$\\theta = 30^\\circ$'), 'θ = 30°');
  assert.equal(hand('$\\dfrac{a+b}{c}$'), '(a+b)/c');
});

test('reasons are spoken as words', () => {
  assert.equal(speak('Subtract $3$ from both sides'), 'Subtract 3 from both sides');
  assert.equal(speak('so $x^2 = 9$'), 'so x squared equals 9');
});

const solution = (steps, checks) => ({
  readable: true, board: 'General', parts: [{ label: '(a)', answer: '$x = 4$', sayAnswer: 'x equals 4', checks,
    steps: steps.map(([working, reason, calc, marks = '']) => ({ working, reason, calc, marks })) }],
  tips: [], beats: [], assumptions: [], unreadable: [],
});
const xIs4 = [{ kind: 'equals', what: 'x = 4', lhs: '2x+3', rhs: '11', vars: [{ name: 'x', value: '4' }], answer: '', places: 0, rounding: 'none', variable: '', angles: 'rad' }];

test('one written line per step, each shown as Rey explains it, in order', () => {
  const s = solution([['$2x + 3 = 11$', '', '2x + 3 = 11'], ['$2x = 8$', 'Subtract 3 from both sides', '2x = 8', 'M1'], ['$x = 4$', 'Divide by 2', 'x = 4', 'A1']], xIs4);
  const beats = boardBeats(s, checkSolution(s));
  assert.deepEqual(beats.map((b) => b.say), ['Subtract 3 from both sides', 'Divide by 2', 'x equals 4']);
  assert.deepEqual(beats.flatMap((b) => b.marks.map((m) => m.text)), ['(a)', '2x + 3 = 11', '2x = 8   M1', 'x = 4   A1', 'Answer: x = 4']);
  assert.ok(beats.flatMap((b) => b.marks).every((m) => m.kind === 'write' && m.x === null && !m.color), 'continues line under line, no red');
});

test('a line Rey\'s checks find wrong is written in red with a cross', () => {
  const s = solution([['$2x + 3 = 11$', 'Start', '2x + 3 = 11'], ['$2x = 7$', 'Subtract 3', '2x = 7'], ['$x = 4$', 'Divide by 2', 'x = 4']], xIs4);
  const marks = boardBeats(s, checkSolution(s), 'Careful: one line did not check out.').flatMap((b) => b.marks);
  const wrong = marks.find((m) => m.text.startsWith('2x = 7'));
  assert.equal(wrong.text, '2x = 7  ✗');
  assert.equal(wrong.color, '#ef4444');
  assert.equal(marks.filter((m) => m.color).length, 1);
});

test('every beat that writes has something to say (silent beats would never be shown)', () => {
  const s = solution([['$2x + 3 = 11$', '', ''], ['$2x = 8$', '', ''], ['$x = 4$', '', '']], xIs4);
  s.parts[0].sayAnswer = '';
  const beats = boardBeats(s, checkSolution(s));
  assert.ok(beats.every((b) => b.say));
  assert.equal(beats.flatMap((b) => b.marks).length, 5);
});
