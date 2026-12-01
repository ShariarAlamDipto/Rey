'use strict';
// Rey's own graph-paper diagram for a worked solution (no grid on screen needed): the same
// items as on-screen graphs (curves, regions, shapes and their matrix images…), computed by
// graph-plot on a synthetic grid with EQUAL scales on both axes (so shapes are not distorted).
// Output is plain data ({width, height, elements}) that the card (DOM) and PDFs (SVG text)
// both render, so neither ever interprets model text as markup.
const { plotGraph } = require('./graph-plot');

const MAX_W = 480; const MAX_H = 420; const MIN_SIDE = 160;
const M = Object.freeze({ left: 34, right: 18, top: 14, bottom: 26 });
const MAX_SPAN = 1e4;

/** 1, 2 or 5 × 10^k close to span/10: gridlines a reader can count. */
function niceStep(span) {
  const raw = span / 10; const k = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((f) => f * k).find((s) => s >= raw) || 10 * k;
}

const fmt = (v) => String(Number(v.toPrecision(6)));

/**
 * @param {{x_min:number, x_max:number, y_min:number, y_max:number, angles:'deg'|'rad', items:Array<object>, caption?:string}} spec
 * @returns {{ok:true, drawing:{width:number,height:number,elements:Array<object>}, facts:string[], errors:Array}
 *   | {ok:false, error:string}}
 */
function buildDiagram(spec) {
  const xs = spec.x_max - spec.x_min; const ys = spec.y_max - spec.y_min;
  if (!(xs > 0 && ys > 0) || xs > MAX_SPAN || ys > MAX_SPAN) return { ok: false, error: 'the diagram range is not usable' };
  let unit = MAX_W / xs;
  if (unit * ys > MAX_H) unit = MAX_H / ys;
  const W = Math.max(MIN_SIDE, unit * xs); const H = Math.max(MIN_SIDE, unit * ys);
  const ux = W / xs; const uy = H / ys;
  const L = M.left; const T = M.top;
  const size = { width: Math.round(L + W + M.right), height: Math.round(T + H + M.bottom) };
  const axes = {
    x1: { value: spec.x_min, px: L }, x2: { value: spec.x_max, px: L + W },
    y1: { value: spec.y_min, px: T + H }, y2: { value: spec.y_max, px: T },
    plot: { left: L, top: T, right: L + W, bottom: T + H },
  };
  const plotted = plotGraph({ axes, angles: spec.angles, items: spec.items }, size);
  if (!plotted.ok) return plotted;

  const X = (v) => L + (v - spec.x_min) * ux; const Y = (v) => T + H - (v - spec.y_min) * uy;
  const elements = [];
  const step = niceStep(Math.max(xs, ys));
  const labelEvery = (unit * step < 22 ? 2 : 1);
  const first = (min) => Math.ceil(min / step - 1e-9) * step;
  for (let v = first(spec.x_min), i = 0; v <= spec.x_max + 1e-9; v += step, i++) {
    elements.push({ t: 'line', x1: X(v), y1: T, x2: X(v), y2: T + H, role: 'grid' });
    if (i % labelEvery === 0 && Math.abs(v) > 1e-9) elements.push({ t: 'text', x: X(v), y: T + H + 16, text: fmt(v), role: 'tick', anchor: 'middle' });
  }
  for (let v = first(spec.y_min), i = 0; v <= spec.y_max + 1e-9; v += step, i++) {
    elements.push({ t: 'line', x1: L, y1: Y(v), x2: L + W, y2: Y(v), role: 'grid' });
    if (i % labelEvery === 0 && Math.abs(v) > 1e-9) elements.push({ t: 'text', x: L - 6, y: Y(v) + 4, text: fmt(v), role: 'tick', anchor: 'end' });
  }
  const ax = spec.y_min <= 0 && spec.y_max >= 0 ? Y(0) : T + H; const ay = spec.x_min <= 0 && spec.x_max >= 0 ? X(0) : L;
  elements.push({ t: 'line', x1: L, y1: ax, x2: L + W, y2: ax, role: 'axis' }, { t: 'line', x1: ay, y1: T, x2: ay, y2: T + H, role: 'axis' });
  elements.push({ t: 'text', x: L + W + 8, y: ax + 4, text: 'x', role: 'axisname', anchor: 'start' }, { t: 'text', x: ay + 6, y: T + 10, text: 'y', role: 'axisname', anchor: 'start' });
  if (spec.x_min <= 0 && spec.x_max >= 0 && spec.y_min <= 0 && spec.y_max >= 0) elements.push({ t: 'text', x: X(0) - 6, y: Y(0) + 16, text: '0', role: 'tick', anchor: 'end' });

  const ordered = [...plotted.byItem.values()].flatMap((v) => v.primitives)
    .sort((a, b) => (a.kind === 'fill' ? -1 : 0) - (b.kind === 'fill' ? -1 : 0)); // shading under lines
  // Labels that would land on another label move down a line instead of overlapping.
  const placed = [];
  const free = (x, y) => {
    let ny = y;
    while (placed.some(([px, py]) => Math.abs(px - x) < 40 && Math.abs(py - ny) < 12)) ny += 13;
    placed.push([x, ny]);
    return ny;
  };
  for (const p of ordered) {
    if (p.kind === 'cross' && p.label) {
      elements.push({ t: 'cross', x: p.at[0], y: p.at[1], color: p.color, label: '' });
      elements.push({ t: 'text', x: p.at[0] + 7, y: free(p.at[0] + 7, p.at[1] - 7), text: p.label, role: 'note', anchor: 'start', color: p.color });
      continue;
    }
    if (p.kind === 'fill') elements.push({ t: 'fill', d: p.polygons.map((poly) => `M${poly.map((q) => q.map((n) => n.toFixed(1)).join(',')).join(' L')} Z`).join(' '), color: p.color });
    else if (p.kind === 'plot') elements.push({ t: 'path', d: p.segments.map((s) => `M${s.map((q) => q.map((n) => n.toFixed(1)).join(',')).join(' L')}`).join(' '), color: p.color, dashed: p.dashed, label: p.label });
    else if (p.kind === 'cross') elements.push({ t: 'cross', x: p.at[0], y: p.at[1], color: p.color, label: p.label });
    else if (p.kind === 'text') elements.push({ t: 'text', x: p.at[0], y: p.at[1] + 6, text: p.label, role: 'tag', anchor: 'middle', color: p.color });
  }
  return {
    ok: true,
    drawing: Object.freeze({ width: size.width, height: size.height, caption: spec.caption || '', elements: Object.freeze(elements) }),
    facts: [...plotted.byItem.values()].flatMap((v) => v.facts),
    errors: plotted.errors,
  };
}

module.exports = { buildDiagram, niceStep };
