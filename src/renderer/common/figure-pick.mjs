// Picking a part of an exact figure by where it is ON SCREEN, not by the first thing a ray hits:
// the see-through faces cover the edges and points inside a solid, and rods are only a few
// pixels wide. The nearest part within a few pixels wins, with a small lead for corners (where
// edges meet) and angle marks (which sit between two edges).

export const POINT_PX = 14;
export const LINE_PX = 9;
// Pixels added to a part's distance: a click equally near a corner and its edge picks the corner.
const BIAS = Object.freeze({ point: 0, angle: 4, edge: 6 });

/** Distance from (x, y) to the segment a-b, all in screen pixels. */
export function segmentDistance(x, y, a, b) {
  const dx = b.x - a.x; const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0;
  return Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
}

/**
 * @param {Array<{id:string, kind:'point'|'angle', at:{x:number,y:number}} | {id:string, kind:'edge', a:{x:number,y:number}, b:{x:number,y:number}}>} items
 *   projected to screen pixels; items behind the camera are left out by the caller
 * @returns {string|null} the id of the part with the lowest biased distance, within reach
 */
export function pickOnScreen(items, x, y) {
  let best = null;
  for (const it of items) {
    const d = it.kind === 'edge' ? segmentDistance(x, y, it.a, it.b) : Math.hypot(x - it.at.x, y - it.at.y);
    const reach = it.kind === 'point' ? POINT_PX : LINE_PX;
    if (d > reach) continue;
    const score = d + BIAS[it.kind];
    if (!best || score < best.score) best = { id: it.id, score };
  }
  return best ? best.id : null;
}
