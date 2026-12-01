'use strict';
// Coordinate mapping between captured images and the overlay window.
// The overlay covers exactly one display in DIP. Model coordinates are normalised to the
// image that was sent, which is either the whole display or a user-selected region of it.

/**
 * @typedef {{x:number,y:number,width:number,height:number}} Rect
 * @typedef {{kind:string,x:number,y:number,w:number,h:number,label:string}} Annotation
 */

/**
 * Maps a normalised annotation into overlay-local DIP coordinates.
 * @param {Annotation} ann
 * @param {Rect} displayBounds display size in DIP (x/y ignored; overlay is display-local)
 * @param {Rect | null} region optional display-local DIP region the image was cropped to
 * @returns {{kind:string,cx:number,cy:number,w:number,h:number,label:string}}
 */
function annotationToOverlay(ann, displayBounds, region) {
  const frame = region || { x: 0, y: 0, width: displayBounds.width, height: displayBounds.height };
  return Object.freeze({
    kind: ann.kind,
    cx: frame.x + ann.x * frame.width,
    cy: frame.y + ann.y * frame.height,
    w: ann.w * frame.width,
    h: ann.h * frame.height,
    label: ann.label,
    color: ann.color || 'red',
    points: (ann.points || []).map(([px, py]) => [frame.x + px * frame.width, frame.y + py * frame.height]),
  });
}

/**
 * Converts a display-local DIP rectangle into a pixel crop rectangle of the captured image.
 * @param {Rect} region display-local DIP
 * @param {{width:number,height:number}} displaySize DIP
 * @param {{width:number,height:number}} imageSize px
 * @returns {Rect}
 */
function regionToImageCrop(region, displaySize, imageSize) {
  const sx = imageSize.width / displaySize.width;
  const sy = imageSize.height / displaySize.height;
  const x = Math.max(0, Math.round(region.x * sx));
  const y = Math.max(0, Math.round(region.y * sy));
  const width = Math.max(1, Math.min(imageSize.width - x, Math.round(region.width * sx)));
  const height = Math.max(1, Math.min(imageSize.height - y, Math.round(region.height * sy)));
  return { x, y, width, height };
}

/**
 * Normalises a dragged rectangle (any drag direction) and clamps it to the display.
 * Returns null when the selection is too small to be intentional.
 * @param {{x1:number,y1:number,x2:number,y2:number}} drag display-local DIP
 * @param {{width:number,height:number}} displaySize
 * @param {number} [minSize]
 * @returns {Rect | null}
 */
function normaliseDragRect(drag, displaySize, minSize = 8) {
  const vals = [drag.x1, drag.y1, drag.x2, drag.y2];
  if (!vals.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  const clampX = (n) => Math.min(displaySize.width, Math.max(0, n));
  const clampY = (n) => Math.min(displaySize.height, Math.max(0, n));
  const x = clampX(Math.min(drag.x1, drag.x2));
  const y = clampY(Math.min(drag.y1, drag.y2));
  const width = clampX(Math.max(drag.x1, drag.x2)) - x;
  const height = clampY(Math.max(drag.y1, drag.y2)) - y;
  if (width < minSize || height < minSize) return null;
  return { x, y, width, height };
}

/**
 * Scales an image size so its long side is at most maxSide, preserving aspect ratio.
 * @param {{width:number,height:number}} size
 * @param {number} maxSide
 */
function fitWithin(size, maxSide) {
  const long = Math.max(size.width, size.height);
  if (long <= maxSide) return { width: size.width, height: size.height };
  const k = maxSide / long;
  return { width: Math.max(1, Math.round(size.width * k)), height: Math.max(1, Math.round(size.height * k)) };
}

module.exports = { annotationToOverlay, regionToImageCrop, normaliseDragRect, fitWithin };
