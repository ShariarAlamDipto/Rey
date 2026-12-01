'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { sanitizeDocument, documentFromSolution } = require('../src/main/tools/document-schema');
const { buildDocumentHtml, fileNameFor } = require('../src/main/tools/document-html');
const { sanitizeSolution } = require('../src/main/math/math-schema');
const { checkSolution } = require('../src/main/math/checks');

const FONTS = 'C:/fonts';

test('documents keep only known block kinds and drop empty blocks', () => {
  const r = sanitizeDocument({ title: 'Vectors', subtitle: '', blocks: [
    { kind: 'heading', text: 'Basics', items: [], rows: [] },
    { kind: 'script', text: 'alert(1)', items: [], rows: [] },
    { kind: 'paragraph', text: '', items: [], rows: [] },
    { kind: 'divider', text: '', items: [], rows: [] },
  ] });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.doc.blocks.map((b) => b.kind), ['heading', 'divider']);
  assert.strictEqual(sanitizeDocument({ title: '', blocks: [] }).ok, false);
});

test('HTML escapes every model string and renders maths as MathML', () => {
  const { doc } = sanitizeDocument({ title: '<img src=x onerror=alert(1)>', subtitle: '', blocks: [
    { kind: 'paragraph', text: 'Area is $\\pi r^2$ <script>x</script>', items: [], rows: [] },
    { kind: 'table', text: '', items: [], rows: [['a', 'b'], ['$\\frac{1}{2}$', '<b>']] },
    { kind: 'math', text: '\\int_0^1 x\\,dx = \\frac{1}{2}', items: [], rows: [] },
  ] });
  const html = buildDocumentHtml(doc, { fontsDir: FONTS, createdAt: new Date(2026, 10, 2) });
  assert.doesNotMatch(html, /<img|<script>x|<b>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /<mi>π<\/mi><msup><mi>r<\/mi><mn>2<\/mn><\/msup>/);
  assert.match(html, /<th>a<\/th><th>b<\/th>/);
  assert.match(html, /<math xmlns="http:\/\/www\.w3\.org\/1998\/Math\/MathML" display="block">/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /2 November 2026/);
});

test('a solution document shows marks, the answer and what Rey checked', () => {
  const { solution } = sanitizeSolution({ is_math: true, readable: true, board: 'Pearson Edexcel IAL P1', topic: 'Quadratics', question: 'Solve $x^2=9$',
    parts: [{ label: '(a)', steps: [{ working: '$x=\\pm 3$', reason: 'square root', marks: 'M1 A1' }], answer: '$x=\\pm 3$', say_answer: '',
      checks: [{ kind: 'equals', what: 'x = 3 works', lhs: 'x^2', rhs: '9', vars: [{ name: 'x', value: '3' }], answer: '', places: 0, rounding: 'none', variable: '', angles: 'rad' }] }],
    tips: ['Remember both signs.'], beats: [], assumptions: [], unreadable: [] });
  const doc = documentFromSolution(solution, checkSolution(solution));
  const html = buildDocumentHtml(doc, { fontsDir: FONTS });
  assert.match(html, /Mark scheme: Pearson Edexcel IAL P1/);
  assert.match(html, /<td class="marks">M1 A1<\/td>/);
  assert.match(html, /class="check ok">Checked by Rey: ✓ x = 3 works/);
  assert.match(html, /Examiner notes/);
});

test('file names are safe and dated', () => {
  assert.strictEqual(fileNameFor('Vectors: <basics>/..\\', new Date(2026, 10, 2, 9, 5)), 'Vectors basics 2026-11-02 0905.pdf');
  assert.strictEqual(fileNameFor('', new Date(2026, 0, 1, 0, 0)), 'Rey document 2026-01-01 0000.pdf');
});
