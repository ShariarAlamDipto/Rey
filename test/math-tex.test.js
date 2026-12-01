'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parse, toString, inlineHtml, segments } = require('../src/renderer/common/math-tex');

const mml = (tex) => toString(parse(tex));

test('fractions, roots and powers become MathML', () => {
  assert.match(mml('\\frac{3}{4}'), /<mfrac><mn>3<\/mn><mn>4<\/mn><\/mfrac>/);
  assert.match(mml('\\sqrt{x+1}'), /<msqrt><mrow><mi>x<\/mi><mo>\+<\/mo><mn>1<\/mn><\/mrow><\/msqrt>/);
  assert.match(mml('\\sqrt[3]{8}'), /<mroot><mn>8<\/mn><mn>3<\/mn><\/mroot>/);
  assert.match(mml('x^{2}'), /<msup><mi>x<\/mi><mn>2<\/mn><\/msup>/);
  assert.match(mml('a_1^2'), /<msubsup><mi>a<\/mi><mn>1<\/mn><mn>2<\/mn><\/msubsup>/);
});

test('greek, operators and functions', () => {
  assert.match(mml('\\theta \\le 90^\\circ'), /<mi>θ<\/mi><mo>≤<\/mo><msup><mn>90<\/mn><mo>∘<\/mo><\/msup>/);
  assert.match(mml('\\sin x'), /<mi mathvariant="normal">sin<\/mi>/);
  assert.match(mml('2 \\times 3'), /<mo>×<\/mo>/);
  assert.match(mml('a-b'), /<mo>−<\/mo>/);
});

test('function names are followed by a thin space, also after a power', () => {
  assert.match(mml('2\\ln 3'), /<mi mathvariant="normal">ln<\/mi><mspace width="0\.17em"><\/mspace><mn>3<\/mn>/);
  assert.match(mml('\\sin^2 x'), /<msup><mi mathvariant="normal">sin<\/mi><mn>2<\/mn><\/msup><mspace width="0\.17em"><\/mspace><mi>x<\/mi>/);
  assert.doesNotMatch(mml('\\ln x'), /fn=/);
});

test('matrices and cases become tables with fences', () => {
  const m = mml('\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}');
  assert.match(m, /<mo stretchy="true">\(<\/mo><mtable><mtr><mtd><mn>1<\/mn><\/mtd><mtd><mn>2<\/mn><\/mtd><\/mtr><mtr>/);
  assert.match(m, /<mo stretchy="true">\)<\/mo>/);
});

test('text is kept as text and escaped', () => {
  assert.match(mml('\\text{area = 5 cm}'), /<mtext>area = 5 cm<\/mtext>/);
  assert.doesNotMatch(mml('\\text{<script>alert(1)</script>}'), /<script>/);
  assert.match(mml('\\text{<b>}'), /&lt;b&gt;/);
});

test('unknown commands render as plain text, never as markup', () => {
  assert.match(mml('\\href{x}'), /<mtext>href<\/mtext>/);
  assert.doesNotMatch(mml('\\onload'), /onload=/);
});

test('deep nesting and huge input stay bounded', () => {
  assert.doesNotThrow(() => mml('{'.repeat(5000) + 'x' + '}'.repeat(5000)));
  assert.doesNotThrow(() => mml('\\frac'.repeat(3000)));
  assert.ok(mml('x'.repeat(100000)).length < 100000);
});

test('inline prose splits on $...$ and escapes the prose', () => {
  assert.deepStrictEqual(segments('Let $x=2$ now'), [{ text: 'Let ' }, { math: 'x=2' }, { text: ' now' }]);
  const html = inlineHtml('a <b> $x$ & $');
  assert.match(html, /^a &lt;b&gt; <math xmlns="http:\/\/www\.w3\.org\/1998\/Math\/MathML"><mi>x<\/mi><\/math> &amp; \$$/);
});
