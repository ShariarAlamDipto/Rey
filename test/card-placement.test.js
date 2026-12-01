'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cardPlacement } = require('../src/main/windows');

const WA = { x: 0, y: 0, width: 1536, height: 816 }; // the owner's laptop at 125%
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('the card never covers the island, wherever the island is (it swallowed the island\'s clicks)', () => {
  for (let y = 0; y <= WA.height - 50; y += 10) {
    const ib = { x: 80, y, width: 320, height: 50 };
    for (const want of [120, 300, 479, 600]) {
      const c = cardPlacement(ib, WA, want);
      assert.ok(!overlaps(c, ib), `island y=${y}, card ${want}: ${JSON.stringify(c)}`);
      assert.ok(c.y >= WA.y && c.y + c.height <= WA.y + WA.height, `on screen: ${JSON.stringify(c)}`);
    }
  }
});

test('the case from the click test: island at y=300, a 479 px menu card', () => {
  const c = cardPlacement({ x: 80, y: 300, width: 320, height: 50 }, WA, 479);
  assert.equal(c.y, 358);              // under the island, the roomier side…
  assert.equal(c.height, 816 - 358);   // …and shorter, so it fits
});

test('normal cases keep their size: under the island at the top, above it near the bottom', () => {
  assert.deepEqual(cardPlacement({ x: 600, y: 10, width: 320, height: 50 }, WA, 300), { x: 540, y: 68, width: 440, height: 300 });
  const low = cardPlacement({ x: 600, y: 740, width: 320, height: 50 }, WA, 300);
  assert.deepEqual(low, { x: 540, y: 432, width: 440, height: 300 });
});
