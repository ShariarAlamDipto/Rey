// Display-only layout for exact figures (the checks always use the true coordinates).
// Exam diagrams are "not drawn accurately": a 45 m mast beside 2000 m of ground would be a
// speck at true scale, so heights are stretched by a whole number and the card says so.

const FLAT_TOL = 1e-6;
const MIN_HEIGHT_SHARE = 0.12; // the tallest height shows as about an eighth of the ground's width (an elevation still looks shallow)
const MAX_STRETCH = 10;
const FLOOR_MARGIN = 0.12;
const MAX_DASHES = 40; // per edge: a tiny edge elsewhere must not turn a long one into 100 000 rods

const range = (points, k) => Math.max(...points.map((p) => p[k])) - Math.min(...points.map((p) => p[k]));

/** How much to stretch heights for display: 1 (true scale) unless the figure is very flat. */
export function heightScale(points) {
  const across = Math.max(range(points, 'x'), range(points, 'y'));
  const up = range(points, 'z');
  if (up <= FLAT_TOL || across <= FLAT_TOL || up >= MIN_HEIGHT_SHARE * across * 0.8) return 1;
  return Math.max(1, Math.min(MAX_STRETCH, Math.round((MIN_HEIGHT_SHARE * across) / up)));
}

/** The floor (z = 0) under a 3D figure, with a margin round every point; null for a flat figure. */
export function floorRect(points) {
  if (range(points, 'z') <= FLAT_TOL) return null;
  const xs = points.map((p) => p.x); const ys = points.map((p) => p.y);
  const pad = Math.max(range(points, 'x'), range(points, 'y'), range(points, 'z')) * FLOOR_MARGIN;
  return { minX: Math.min(...xs) - pad, maxX: Math.max(...xs) + pad, minY: Math.min(...ys) - pad, maxY: Math.max(...ys) + pad };
}

/**
 * Dash layout for one dashed edge of display length `len`, aiming for dashes of `dash`. The
 * count is capped (dashes lengthen instead) and a zero-length edge gets no dashes.
 * @returns {{ count: number, dash: number }}
 */
export function dashLayout(len, dash) {
  if (!(len > 0) || !Number.isFinite(len)) return { count: 0, dash: 0 };
  const size = Math.max(Number.isFinite(dash) && dash > 0 ? dash : 0, len / (2 * MAX_DASHES));
  return { count: Math.max(1, Math.min(MAX_DASHES, Math.floor(len / (size * 2)))), dash: size };
}
