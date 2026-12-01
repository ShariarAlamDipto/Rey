'use strict';
// Turns a simple 2D diagram (triangle, square, rectangle, circle, ellipse) into closed outline
// marks drawn directly over the user's screen, instead of inside the floating visual card.
// Diagram coordinates are 0..1 of a 1000x700 card; the same aspect is kept on screen, so an
// equilateral triangle or a square stays exact.

const SCREEN_SHAPES = Object.freeze(['triangle', 'square', 'rect', 'circle', 'ellipse']);
const CARD_ASPECT = 1000 / 700;

/** True when every part of the visual can be drawn as an outline on the screen. */
function isScreenDrawable(visual) {
  return Boolean(visual && visual.kind === 'diagram' && visual.objects.length
    && visual.objects.length <= 8 && visual.objects.every((o) => SCREEN_SHAPES.includes(o.shape)));
}

/** Corner/outline points of one part in card units (0..1 x, 0..1 y). */
function outline(o) {
  const hw = Math.abs(o.w) / 2;
  const hh = Math.abs(o.h) / 2;
  if (o.shape === 'triangle') return [[o.x, o.y - hh], [o.x + hw, o.y + hh], [o.x - hw, o.y + hh]];
  if (o.shape === 'square' || o.shape === 'rect') return [[o.x - hw, o.y - hh], [o.x + hw, o.y - hh], [o.x + hw, o.y + hh], [o.x - hw, o.y + hh]];
  const pts = [];
  for (let i = 0; i < 32; i++) {
    const t = (i / 32) * Math.PI * 2;
    pts.push([o.x + Math.cos(t) * hw, o.y + Math.sin(t) * hh]);
  }
  return pts;
}

/**
 * @param {{objects:Array}} visual a validated diagram
 * @param {{width:number,height:number}} display overlay size in DIP
 * @returns {Array<{kind:'shape', points:number[][], color:string, label:string, cx:number, cy:number, w:number, h:number}>}
 */
function toScreenOutlines(visual, display) {
  // Fit the card area into the middle 55% of the screen, keeping the card's aspect ratio.
  const boxH = Math.min(display.height * 0.55, (display.width * 0.55) / CARD_ASPECT);
  const boxW = boxH * CARD_ASPECT;
  const left = (display.width - boxW) / 2;
  const top = (display.height - boxH) / 2;
  const toScreen = ([x, y]) => [Math.round(left + x * boxW), Math.round(top + y * boxH)];
  return visual.objects.map((o) => {
    const points = outline(o).map(toScreen);
    const [cx, cy] = toScreen([o.x, o.y]);
    return { kind: 'shape', points, color: o.color, label: o.label || '', cx, cy, w: 0, h: 0 };
  });
}

module.exports = { isScreenDrawable, toScreenOutlines, SCREEN_SHAPES };
