// Exact shape geometry in one uniformly scaled SVG coordinate space.
export const DIAGRAM_WIDTH = 1000;
export const DIAGRAM_HEIGHT = 700;

export function diagramPrimitive(o) {
  const x = o.x * DIAGRAM_WIDTH, y = o.y * DIAGRAM_HEIGHT;
  const w = Math.abs(o.w) * DIAGRAM_WIDTH, h = Math.abs(o.h) * DIAGRAM_HEIGHT;
  if (o.shape === 'square') return { tag: 'rect', attrs: { x: x - w / 2, y: y - w / 2, width: w, height: w, rx: 0 } };
  if (o.shape === 'triangle') {
    const height = w * Math.sqrt(3) / 2;
    return { tag: 'polygon', attrs: { points: `${x},${y - height / 2} ${x - w / 2},${y + height / 2} ${x + w / 2},${y + height / 2}` } };
  }
  if (o.shape === 'circle') return { tag: 'circle', attrs: { cx: x, cy: y, r: w / 2 } };
  if (o.shape === 'rect') return { tag: 'rect', attrs: { x: x - w / 2, y: y - h / 2, width: w, height: h, rx: 0 } };
  if (o.shape === 'ellipse') return { tag: 'ellipse', attrs: { cx: x, cy: y, rx: w / 2, ry: h / 2 } };
  if (o.shape === 'polygon') {
    const loopPath = (loop) => loop.map(([px, py], i) => `${i ? 'L' : 'M'}${x + px * w},${y - py * h}`).join(' ') + ' Z';
    return { tag: 'path', attrs: { d: [o.profile, ...(o.holes || [])].map(loopPath).join(' '), 'fill-rule': 'evenodd' } };
  }
  return null;
}
