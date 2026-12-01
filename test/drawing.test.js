'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { toSvgString } = require('../src/renderer/common/drawing');

test('diagram text is escaped and only straight-line paths are drawn', () => {
  const svg = toSvgString({ width: 100, height: 80, elements: [
    { t: 'text', x: 10, y: 10, text: '<script>alert(1)</script>', role: 'tag', anchor: 'middle', color: 'red' },
    { t: 'path', d: 'M0,0 L10,10', color: 'blue', dashed: true },
    { t: 'path', d: 'M0,0 L10,10" onload="alert(1)', color: 'blue' },
    { t: 'fill', d: 'javascript:alert(1)', color: 'red' },
    { t: 'cross', x: '5" onmouseover="x', y: 5, color: 'green', label: 'max 17' },
    { t: 'image', href: 'http://evil' },
  ] });
  assert.doesNotMatch(svg, /<script|onload|onmouseover|javascript|<image/);
  assert.match(svg, /&lt;script&gt;/);
  assert.match(svg, /stroke-dasharray="6 4"/);
  assert.match(svg, />max 17</);
});
