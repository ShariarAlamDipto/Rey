'use strict';
// Handwriting on the screen must be space aware: no line written over another line, over the
// question, or off the screen (owner, 2026-11-02: working written low on the screen piled up).
const test = require('node:test');
const assert = require('node:assert/strict');
const { writingToOverlay } = require('../src/main/handwriting');
const { busyGrid, emptyGrid, busyShare, overlaps } = require('../src/main/writing-space');

const DISPLAY = { width: 1536, height: 816 };

/** A screenshot with "question text" (dark stripes on white) over the left 60% of the screen. */
function screenshotWithText() {
  const width = 768; const height = 408; // half resolution, like a scaled capture
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y++) {
    if (y % 12 > 3) continue; // a line of text every 12 px
    for (let x = 0; x < width * 0.6; x++) data.fill(20, (y * width + x) * 4, (y * width + x) * 4 + 3);
  }
  return { data, width, height };
}

/** Writes lines like the talk path does: the first with a position, the rest continuing. */
function writeLines(lines, first, ctx) {
  const items = [];
  let card = null;
  for (const [i, text] of lines.entries()) {
    const mark = i === 0 ? { kind: 'write', text, x: first.x, y: first.y, w: 0 } : { kind: 'write', text, x: null, y: null, w: 0 };
    const r = writingToOverlay(mark, { display: DISPLAY, card, grid: ctx.grid, taken: items.map(({ x, y, width, height }) => ({ x, y, width, height })) });
    card = r.card;
    items.push(r.item);
  }
  return items;
}

const STEPS = ['MQ = 12 / 2 = 6 cm', 'MR^2 = 6^2 + 12^2 = 180', 'MR = 13.42 cm', 'tan θ = 8 / 13.42', 'θ = 30.8°',
  'XN = 4 tan 70° = 10.99', 'PK^2 = 6^2 + 12^2', 'PU^2 = 180 + 10.99^2', 'PU = 17.2 cm'];

test('working started low on the screen never piles up: every line has its own space, all on screen', () => {
  const items = writeLines(STEPS, { x: 0.55, y: 0.86 }, { grid: null });
  for (const [i, a] of items.entries()) {
    assert.ok(a.y >= 0 && a.y + a.height <= DISPLAY.height, `line ${i} on screen`);
    for (const b of items.slice(0, i)) assert.ok(!overlaps(a, b), `line ${i} overlaps an earlier line`);
  }
});

test('writing asked for on top of the question moves into the nearest empty space', () => {
  const grid = busyGrid(screenshotWithText(), { x: 0, y: 0, width: DISPLAY.width, height: DISPLAY.height }, DISPLAY);
  assert.ok(busyShare(grid, { x: 100, y: 100, width: 300, height: 200 }) > 0.5, 'the text area reads as busy');
  assert.ok(busyShare(grid, { x: 1000, y: 100, width: 300, height: 200 }) === 0, 'the blank right side reads as free');
  const items = writeLines(STEPS.slice(0, 4), { x: 0.2, y: 0.3 }, { grid });
  for (const it of items) assert.ok(busyShare(grid, it) <= 0.05, `line at ${it.x},${it.y} covers the question`);
});

test('a second piece of writing does not land on the first', () => {
  const first = writeLines(STEPS.slice(0, 3), { x: 0.6, y: 0.2 }, { grid: null });
  const taken = first.map(({ x, y, width, height }) => ({ x, y, width, height }));
  const r = writingToOverlay({ kind: 'write', text: 'Part (b)', x: 0.6, y: 0.2, w: 0 }, { display: DISPLAY, card: null, grid: emptyGrid(DISPLAY), taken });
  assert.ok(taken.every((t) => !overlaps(t, r.item)));
});
