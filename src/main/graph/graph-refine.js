'use strict';
// Sharpens the model's axis reading with the screenshot itself: a labelled value sits on a
// gridline, so each tick position is moved to the strongest straight line within a few
// pixels, but only when a clear line is there. Pure; works on a grayscale image.

const RADIUS_PX = 10;     // how far a reading may move
const MIN_CONTRAST = 8;   // gray levels a gridline must stand out from its surroundings
const SIDE_PX = 3;        // distance to the "background" columns/rows a line is compared with
const KEEP_WITHIN_PX = 0.6; // a reading already this close to the line is left as it is

/** Gray value 0..255 at (x, y), or NaN outside the image. */
const at = (img, x, y) => (x < 0 || y < 0 || x >= img.width || y >= img.height ? NaN : img.data[y * img.width + x]);

/**
 * How much a full-length line at position `pos` stands out, averaged along the plot.
 * @param {'x'|'y'} axis 'x' = a vertical line at column pos; 'y' = a horizontal line at row pos
 */
function lineContrast(img, axis, pos, from, to) {
  let sum = 0; let n = 0;
  for (let t = from; t <= to; t += 2) {
    const [c, a, b] = axis === 'x'
      ? [at(img, pos, t), at(img, pos - SIDE_PX, t), at(img, pos + SIDE_PX, t)]
      : [at(img, t, pos), at(img, t, pos - SIDE_PX), at(img, t, pos + SIDE_PX)];
    if (Number.isNaN(c) || Number.isNaN(a) || Number.isNaN(b)) continue;
    sum += Math.abs((a + b) / 2 - c); // dark lines on light paper, or light lines on a dark page
    n++;
  }
  return n ? sum / n : 0;
}

/** The strongest line near `px`, or null when there is no clear one. */
function snap(img, axis, px, plot) {
  const [from, to] = axis === 'x'
    ? [Math.max(0, Math.round(plot.top)), Math.min(img.height - 1, Math.round(plot.bottom))]
    : [Math.max(0, Math.round(plot.left)), Math.min(img.width - 1, Math.round(plot.right))];
  if (to - from < 20) return null;
  const centre = Math.round(px);
  let best = null;
  for (let p = centre - RADIUS_PX; p <= centre + RADIUS_PX; p++) {
    const score = lineContrast(img, axis, p, from, to);
    if (!best || score > best.score) best = { pos: p, score };
  }
  if (!best || best.score < MIN_CONTRAST) return null;
  // A thin line in a resized screenshot spreads over two pixels: take the contrast-weighted
  // centre of the peak, +0.5 because pixel i covers [i, i+1) while positions are continuous.
  let w = 0; let sum = 0;
  for (let p = best.pos - 1; p <= best.pos + 1; p++) {
    const s = lineContrast(img, axis, p, from, to);
    w += s; sum += s * p;
  }
  return sum / w + 0.5;
}

/**
 * @param {{x1,x2,y1,y2,plot}} axes model reading, image pixels
 * @param {{width:number,height:number,data:Uint8Array}} img grayscale screenshot
 * @returns {{axes:object, moved:Array<{tick:string, from:number, to:number}>}}
 */
function refineAxes(axes, img) {
  const out = { ...axes }; const moved = [];
  for (const [tick, axis] of [['x1', 'x'], ['x2', 'x'], ['y1', 'y'], ['y2', 'y']]) {
    const pos = snap(img, axis, axes[tick].px, axes.plot);
    if (pos !== null && Math.abs(pos - axes[tick].px) > KEEP_WITHIN_PX) {
      out[tick] = { ...axes[tick], px: Math.round(pos * 100) / 100 };
      moved.push({ tick, from: axes[tick].px, to: out[tick].px });
    }
  }
  return { axes: out, moved };
}

/** BGRA bitmap (Electron nativeImage.toBitmap) -> grayscale. */
function grayFromBGRA(buffer, width, height) {
  const data = new Uint8Array(width * height);
  for (let i = 0, j = 0; j < data.length; i += 4, j++) data[j] = (buffer[i + 2] * 299 + buffer[i + 1] * 587 + buffer[i] * 114) / 1000;
  return { width, height, data };
}

module.exports = { refineAxes, grayFromBGRA, lineContrast, RADIUS_PX };
