'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { annotationToOverlay, regionToImageCrop, normaliseDragRect, fitWithin } = require('../src/main/geometry');

const display = { x: -1920, y: 0, width: 1920, height: 1080 }; // negative origin: left-hand monitor

test('maps full-display annotations ignoring the display origin (overlay is display-local)', () => {
  const o = annotationToOverlay({ kind: 'arrow', x: 0.5, y: 0.25, w: 0, h: 0, label: '' }, display, null);
  assert.equal(o.cx, 960);
  assert.equal(o.cy, 270);
});

test('maps region annotations through the region offset and size', () => {
  const region = { x: 100, y: 200, width: 400, height: 300 };
  const o = annotationToOverlay({ kind: 'box', x: 0.5, y: 0.5, w: 0.5, h: 0.2, label: 'x' }, display, region);
  assert.equal(o.cx, 300);
  assert.equal(o.cy, 350);
  assert.equal(o.w, 200);
  assert.equal(o.h, 60);
});

test('region crop scales DIP to image pixels (150% DPI) and clamps to the image', () => {
  const crop = regionToImageCrop({ x: 100, y: 100, width: 200, height: 100 }, { width: 1280, height: 720 }, { width: 1920, height: 1080 });
  assert.deepEqual(crop, { x: 150, y: 150, width: 300, height: 150 });
  const edge = regionToImageCrop({ x: 1200, y: 700, width: 500, height: 500 }, { width: 1280, height: 720 }, { width: 1920, height: 1080 });
  assert.equal(edge.x + edge.width, 1920);
  assert.equal(edge.y + edge.height, 1080);
});

test('drag rectangles normalise any direction, clamp, and reject tiny selections', () => {
  assert.deepEqual(normaliseDragRect({ x1: 300, y1: 200, x2: 100, y2: 50 }, { width: 1000, height: 800 }), { x: 100, y: 50, width: 200, height: 150 });
  assert.deepEqual(normaliseDragRect({ x1: -50, y1: -50, x2: 60, y2: 60 }, { width: 1000, height: 800 }), { x: 0, y: 0, width: 60, height: 60 });
  assert.equal(normaliseDragRect({ x1: 10, y1: 10, x2: 12, y2: 40 }, { width: 1000, height: 800 }), null);
  assert.equal(normaliseDragRect({ x1: 'a', y1: 10, x2: 12, y2: 40 }, { width: 1000, height: 800 }), null);
});

test('fitWithin keeps aspect ratio and never upscales', () => {
  assert.deepEqual(fitWithin({ width: 3840, height: 2160 }, 1568), { width: 1568, height: 882 });
  assert.deepEqual(fitWithin({ width: 800, height: 600 }, 1568), { width: 800, height: 600 });
  assert.deepEqual(fitWithin({ width: 1080, height: 1920 }, 1568), { width: 882, height: 1568 });
});
