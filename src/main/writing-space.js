'use strict';
// Where on the screen Rey can write without covering anything. The screenshot is cut into small
// cells; a cell is "busy" if it has contrast in it (text, lines, a diagram), "free" if it is
// plain background (a white page, an editor's dark margin). Writing goes where the cells are
// free, close to where the model asked, and never over writing Rey already put there.
// Pure functions: the controller decodes the screenshot (see bitmapFromJpeg in controller.js).

const CELL = 16;            // DIP per grid cell
const CONTRAST = 42;        // luminance range (0-255) inside a cell that counts as content
const MAX_BUSY = 0.03;      // a spot this busy (share of cells) still counts as empty
const GAP = 24;             // DIP between a column of writing and its neighbour

/**
 * Busy/free grid in display DIP from a BGRA bitmap of the captured frame.
 * @param {{data:Uint8Array|Buffer, width:number, height:number}} bitmap the screenshot (BGRA)
 * @param {{x:number,y:number,width:number,height:number}} frame display-DIP rectangle the bitmap shows
 * @param {{width:number,height:number}} display display size in DIP
 * @returns {{cols:number, rows:number, cell:number, busy:Uint8Array, sum:Int32Array}}
 */
function busyGrid(bitmap, frame, display) {
  const cols = Math.ceil(display.width / CELL);
  const rows = Math.ceil(display.height / CELL);
  const busy = new Uint8Array(cols * rows); // outside the captured frame: unknown, counted free
  const sx = bitmap.width / frame.width; const sy = bitmap.height / frame.height;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = c * CELL - frame.x; const y0 = r * CELL - frame.y;
      if (x0 + CELL <= 0 || y0 + CELL <= 0 || x0 >= frame.width || y0 >= frame.height) continue;
      let lo = 255; let hi = 0;
      const px0 = Math.max(0, Math.floor(x0 * sx)); const px1 = Math.min(bitmap.width, Math.ceil((x0 + CELL) * sx));
      const py0 = Math.max(0, Math.floor(y0 * sy)); const py1 = Math.min(bitmap.height, Math.ceil((y0 + CELL) * sy));
      const step = Math.max(1, Math.floor((px1 - px0) / 8));
      for (let py = py0; py < py1; py += step) {
        for (let px = px0; px < px1; px += step) {
          const i = (py * bitmap.width + px) * 4;
          const lum = (bitmap.data[i] * 29 + bitmap.data[i + 1] * 150 + bitmap.data[i + 2] * 77) >> 8; // BGRA
          if (lum < lo) lo = lum;
          if (lum > hi) hi = lum;
        }
      }
      if (hi - lo > CONTRAST) busy[r * cols + c] = 1;
    }
  }
  return withSums({ cols, rows, cell: CELL, busy });
}

/** An all-free grid (no screenshot): placement still avoids the screen edges and earlier writing. */
function emptyGrid(display) {
  const cols = Math.ceil(display.width / CELL); const rows = Math.ceil(display.height / CELL);
  return withSums({ cols, rows, cell: CELL, busy: new Uint8Array(cols * rows) });
}

/** Summed-area table, so the busy share of any rectangle is four lookups. */
function withSums(g) {
  const sum = new Int32Array((g.cols + 1) * (g.rows + 1));
  for (let r = 0; r < g.rows; r++) {
    for (let c = 0; c < g.cols; c++) {
      sum[(r + 1) * (g.cols + 1) + c + 1] = g.busy[r * g.cols + c] + sum[r * (g.cols + 1) + c + 1] + sum[(r + 1) * (g.cols + 1) + c] - sum[r * (g.cols + 1) + c];
    }
  }
  return { ...g, sum };
}

/** Share (0..1) of the rectangle's cells that have content in them. */
function busyShare(g, rect) {
  const c0 = Math.max(0, Math.floor(rect.x / g.cell)); const r0 = Math.max(0, Math.floor(rect.y / g.cell));
  const c1 = Math.min(g.cols, Math.ceil((rect.x + rect.width) / g.cell)); const r1 = Math.min(g.rows, Math.ceil((rect.y + rect.height) / g.cell));
  if (c1 <= c0 || r1 <= r0) return 0;
  const W = g.cols + 1;
  const n = g.sum[r1 * W + c1] - g.sum[r0 * W + c1] - g.sum[r1 * W + c0] + g.sum[r0 * W + c0];
  return n / ((c1 - c0) * (r1 - r0));
}

const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * True if writing in `rect` would cover content, earlier writing, or leave the screen.
 * @param {{x:number,y:number,width:number,height:number}} rect
 */
function blocked(g, rect, { display, taken = [], margin = 12 }) {
  if (rect.x < margin || rect.y < margin || rect.x + rect.width > display.width - margin || rect.y + rect.height > display.height - margin) return true;
  if (taken.some((t) => overlaps(rect, t))) return true;
  return busyShare(g, rect) > MAX_BUSY;
}

/**
 * The top-left of the nearest free spot for a w x h block of writing, searching outwards from
 * `near`. Falls back to the least-covered spot if the screen has no fully free one.
 * @returns {{x:number, y:number, free:boolean}}
 */
function findSpace(g, { width, height }, near, { display, taken = [], margin = 12 }) {
  const w = Math.min(width, display.width - 2 * margin); const h = Math.min(height, display.height - 2 * margin);
  let best = null;
  const step = g.cell;
  for (let y = margin; y + h <= display.height - margin; y += step) {
    for (let x = margin; x + w <= display.width - margin; x += step) {
      const rect = { x, y, width: w, height: h };
      const cover = busyShare(g, rect) + (taken.some((t) => overlaps(rect, t)) ? 1 : 0);
      const dist = Math.hypot(x - near.x, y - near.y) / Math.hypot(display.width, display.height);
      // Free spots win outright; among them the nearest. Otherwise the least covered.
      const score = (cover > MAX_BUSY ? 10 + cover * 10 : 0) + dist;
      if (!best || score < best.score) best = { x, y, score, free: cover <= MAX_BUSY };
    }
  }
  return best ? { x: best.x, y: best.y, free: best.free } : { x: margin, y: margin, free: false };
}

module.exports = { busyGrid, emptyGrid, busyShare, blocked, findSpace, overlaps, CELL, GAP };
