'use strict';
// Graph coordinates -> screenshot pixels, and what to draw, all computed by Rey: curves are
// sampled with Rey's calculator, tangents use a numerical derivative, readings and
// intersections are solved numerically. Pure functions; the output is in image pixels.

const { parse, evaluateTree } = require('../math/evaluate');
const { computeRegion, STRICT } = require('./graph-region');
const { transformShape, point: showPoint } = require('./graph-transform');

const SAMPLES = 480;
const MIN_TICK_GAP_PX = 20;

/** Linear map between two labelled values on one axis. */
function axisMap(t1, t2) {
  const k = (t2.px - t1.px) / (t2.value - t1.value);
  return { toPx: (v) => t1.px + (v - t1.value) * k, toValue: (px) => t1.value + (px - t1.px) / k };
}

/**
 * @param {{x1,x2,y1,y2,plot:{left,top,right,bottom}}} axes ticks {value, px} in image pixels
 * @param {{width:number,height:number}} imageSize
 * @returns {{ok:true, map:object} | {ok:false, error:string}}
 */
function makeMapping(axes, imageSize) {
  const { x1, x2, y1, y2, plot } = axes;
  if (x1.value === x2.value || y1.value === y2.value) return { ok: false, error: 'the two axis values read are the same' };
  if (Math.abs(x2.px - x1.px) < MIN_TICK_GAP_PX || Math.abs(y2.px - y1.px) < MIN_TICK_GAP_PX) return { ok: false, error: 'the axis values read are too close together to be accurate' };
  const slack = 0.02 * Math.max(imageSize.width, imageSize.height);
  if (!(plot.left < plot.right && plot.top < plot.bottom) || plot.right - plot.left < 40 || plot.bottom - plot.top < 40
    || plot.left < -slack || plot.top < -slack || plot.right > imageSize.width + slack || plot.bottom > imageSize.height + slack) {
    return { ok: false, error: 'the grid area is outside the screenshot' };
  }
  const mx = axisMap(x1, x2); const my = axisMap(y1, y2);
  const xs = [mx.toValue(plot.left), mx.toValue(plot.right)].sort((a, b) => a - b);
  const ys = [my.toValue(plot.bottom), my.toValue(plot.top)].sort((a, b) => a - b);
  return {
    ok: true,
    map: Object.freeze({
      toPx: (x, y) => [mx.toPx(x), my.toPx(y)],
      xMin: xs[0], xMax: xs[1], yMin: ys[0], yMax: ys[1], plot,
    }),
  };
}

/** Decimal places for values read off each axis (about a tenth of a small square). */
const placesFor = (span) => (span <= 2 ? 2 : span <= 25 ? 1 : 0);
function readingPlaces(map) {
  return { x: placesFor(map.xMax - map.xMin), y: placesFor(map.yMax - map.yMin) };
}
const fmt = (v, dp) => { const s = v.toFixed(dp); return Number(s) === 0 ? (0).toFixed(dp) : s; };

function compile(expr, angles) {
  const tree = parse(expr);
  return (x) => { try { return evaluateTree(tree, { x }, angles); } catch { return NaN; } };
}

/** Samples y = f(x) into pixel polylines, broken where the curve leaves the grid or jumps. */
function sampleCurve(f, from, to, map) {
  const a = Math.max(map.xMin, Math.min(from, to)); const b = Math.min(map.xMax, Math.max(from, to));
  const segments = []; let seg = [];
  const inside = (y) => Number.isFinite(y) && y >= map.yMin && y <= map.yMax;
  const jump = (map.plot.bottom - map.plot.top) * 0.8;
  let prev = null;
  for (let i = 0; i <= SAMPLES; i++) {
    const x = a + ((b - a) * i) / SAMPLES;
    const y = f(x);
    if (inside(y)) {
      const p = map.toPx(x, y);
      if (prev && !prev.inside && Number.isFinite(prev.y)) seg.push(map.toPx(...edge(prev, { x, y }, map)));
      if (seg.length && Math.abs(p[1] - seg[seg.length - 1][1]) > jump) { segments.push(seg); seg = []; } // asymptote
      seg.push(p);
    } else if (prev?.inside) {
      if (Number.isFinite(y)) seg.push(map.toPx(...edge(prev, { x, y }, map)));
      segments.push(seg); seg = [];
    }
    prev = { x, y, inside: inside(y) };
  }
  if (seg.length) segments.push(seg);
  return segments.filter((s) => s.length >= 2);
}

/** Where the straight piece between two samples crosses the top or bottom of the grid. */
function edge(p, q, map) {
  const bound = (p.inside ? q.y : p.y) > map.yMax ? map.yMax : map.yMin;
  const t = (bound - p.y) / (q.y - p.y);
  return [p.x + (q.x - p.x) * (Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0), bound];
}

/** Roots of g on [a, b]: sign changes refined by bisection. */
function roots(g, a, b) {
  const out = [];
  const n = 2000;
  let px = a; let py = g(a);
  for (let i = 1; i <= n; i++) {
    const x = a + ((b - a) * i) / n; const y = g(x);
    if (Number.isFinite(py) && Number.isFinite(y)) {
      if (py === 0) out.push(px);
      else if (py * y < 0 && Math.abs(py - y) < 1e6) {
        let lo = px; let hi = x; let glo = py;
        for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; const gm = g(mid); if (glo * gm <= 0) hi = mid; else { lo = mid; glo = gm; } }
        out.push((lo + hi) / 2);
      }
    }
    px = x; py = y;
  }
  return out.filter((r, i) => i === 0 || Math.abs(r - out[i - 1]) > (b - a) * 1e-6).slice(0, 8);
}

const cross = (id, map, x, y, color, label) => ({ id, kind: 'cross', at: map.toPx(x, y), color, label });
const plotOf = (id, segments, color, dashed, label = '') => ({ id, kind: 'plot', segments, color, dashed, label });
const fillOf = (id, polygons, map, color) => ({ id, kind: 'fill', polygons: polygons.map((p) => p.map(([x, y]) => map.toPx(x, y))), color });
const textAt = (id, map, x, y, color, label) => ({ id, kind: 'text', at: map.toPx(x, y), color, label });
const closed = (pts) => [...pts, pts[0]];

/** Centre of the largest polygon (by vertex count) — where a region's label goes. */
function centreOf(polygons) {
  const p = polygons.reduce((a, b) => (b.length > a.length ? b : a), polygons[0]);
  return [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
}

/** Dashed guides from the axes to a point, as a student draws for a reading. */
function guides(id, map, x, y, color) {
  const baseY = map.yMin <= 0 && map.yMax >= 0 ? 0 : map.yMin;
  const baseX = map.xMin <= 0 && map.xMax >= 0 ? 0 : map.xMin;
  return plotOf(id, [[map.toPx(x, baseY), map.toPx(x, y)], [map.toPx(x, y), map.toPx(baseX, y)]], color, true);
}

function drawItem(item, map, angles, dp, lookup) {
  const out = []; const facts = [];
  const xFrom = item.from ?? map.xMin; const xTo = item.to ?? map.xMax;
  const f = item.expr ? compile(item.expr, angles) : null;
  const need = (cond, msg) => { if (!cond) throw new Error(msg); };
  switch (item.kind) {
    case 'curve':
    case 'line': {
      need(f, 'no expression');
      const segments = sampleCurve(f, xFrom, xTo, map);
      need(segments.length, 'the curve is not inside the grid');
      out.push(plotOf(item.id, segments, item.color, item.dashed, item.label));
      break;
    }
    case 'vline': need(item.x !== null && item.x >= map.xMin && item.x <= map.xMax, 'x is outside the grid');
      out.push(plotOf(item.id, [[map.toPx(item.x, map.yMin), map.toPx(item.x, map.yMax)]], item.color, item.dashed, item.label)); break;
    case 'hline': need(item.y !== null && item.y >= map.yMin && item.y <= map.yMax, 'y is outside the grid');
      out.push(plotOf(item.id, [[map.toPx(xFrom, item.y), map.toPx(xTo, item.y)]], item.color, item.dashed, item.label)); break;
    case 'point': need(item.x !== null && item.y !== null, 'the point needs x and y');
      out.push(cross(item.id, map, item.x, item.y, item.color, item.label)); break;
    case 'tangent': {
      need(f && item.x !== null, 'the tangent needs a curve and x');
      const h = 1e-5 * Math.max(1, Math.abs(item.x));
      const y0 = f(item.x); const m = (f(item.x + h) - f(item.x - h)) / (2 * h);
      need(Number.isFinite(y0) && Number.isFinite(m), 'the curve is not defined there');
      const half = 0.3 * (map.xMax - map.xMin);
      const segments = sampleCurve((x) => y0 + m * (x - item.x), item.x - half, item.x + half, map);
      out.push(plotOf(item.id, segments, item.color, item.dashed, item.label), cross(`${item.id}:at`, map, item.x, y0, item.color, ''));
      facts.push(`The gradient of the tangent at x = ${fmt(item.x, dp.x)} is about ${Number(m.toPrecision(2))}.`);
      break;
    }
    case 'reading': {
      need(f, 'no expression');
      if (item.x !== null) {
        const y = f(item.x);
        need(Number.isFinite(y) && y >= map.yMin && y <= map.yMax, 'that reading is off the grid');
        out.push(guides(item.id, map, item.x, y, item.color), cross(`${item.id}:pt`, map, item.x, y, item.color, `y ≈ ${fmt(y, dp.y)}`));
        facts.push(`When x = ${fmt(item.x, dp.x)}, y is about ${fmt(y, dp.y)}.`);
      } else {
        need(item.y !== null, 'the reading needs x or y');
        const xs = roots((x) => f(x) - item.y, xFrom, xTo);
        need(xs.length, `the curve does not reach y = ${fmt(item.y, dp.y)} on the grid`);
        xs.forEach((x, i) => out.push(guides(`${item.id}:${i}`, map, x, item.y, item.color), cross(`${item.id}:pt${i}`, map, x, item.y, item.color, `x ≈ ${fmt(x, dp.x)}`)));
        facts.push(`y = ${fmt(item.y, dp.y)} when x is about ${xs.map((x) => fmt(x, dp.x)).join(' and ')}.`);
      }
      break;
    }
    case 'intersections': {
      need(f, 'no expression');
      const g = compile(item.expr2 || '0', angles);
      const xs = roots((x) => f(x) - g(x), xFrom, xTo).filter((x) => { const y = f(x); return y >= map.yMin && y <= map.yMax; });
      need(xs.length, 'the graphs do not meet on the grid');
      xs.forEach((x, i) => out.push(guides(`${item.id}:${i}`, map, x, f(x), item.color), cross(`${item.id}:pt${i}`, map, x, f(x), item.color, `x ≈ ${fmt(x, dp.x)}`)));
      facts.push(`They meet where x is about ${xs.map((x) => fmt(x, dp.x)).join(' and ')}.`);
      break;
    }
    case 'region': {
      const r = computeRegion(item, map, angles);
      // Shading first, so the boundary lines sit on top of it.
      if (item.shade === 'wanted' && r.wanted.length) out.push(fillOf(`${item.id}:fill`, r.wanted, map, item.color));
      if (item.shade === 'unwanted') r.unwanted.forEach((polys, i) => { if (polys.length) out.push(fillOf(`${item.id}:u${i}`, polys, map, 'purple')); });
      // Boundaries: solid for <= and >=, dashed for < and > (the exam convention).
      r.constraints.forEach((c, i) => {
        const dashed = STRICT.has(c.op);
        const segments = c.solved_for === 'x' ? [[map.toPx(c.constant, map.yMin), map.toPx(c.constant, map.yMax)]] : sampleCurve(c.f, map.xMin, map.xMax, map);
        if (segments.length) out.push(plotOf(`${item.id}:b${i}`, segments, 'blue', dashed));
      });
      need(r.wanted.length, 'no point of the grid satisfies every inequality');
      const [cx, cy] = centreOf(r.wanted);
      out.push(textAt(`${item.id}:label`, map, cx, cy, item.color, item.label || 'R'));
      facts.push('Rey checked that every rearranged inequality says the same as the one in the question.');
      if (r.vertices.length && r.vertices.length <= 8) facts.push(`The region has corners at ${r.vertices.map(showPoint).join(', ')}.`);
      if (item.integer_points && r.lattice) {
        r.lattice.slice(0, 60).forEach(([x, y], i) => out.push(cross(`${item.id}:p${i}`, map, x, y, item.color, '')));
        facts.push(r.lattice.length <= 20 ? `The points with integer coordinates in the region are ${r.lattice.map(showPoint).join(', ')}.` : `There are ${r.lattice.length} points with integer coordinates in the region.`);
      }
      if (r.best) {
        out.push(cross(`${item.id}:best`, map, r.best.x, r.best.y, 'green', `${item.goal} ${Number(r.best.value.toPrecision(6))}`));
        facts.push(`The ${item.goal === 'max' ? 'maximum' : 'minimum'} of ${item.objective} is ${Number(r.best.value.toPrecision(6))}, at ${showPoint([r.best.x, r.best.y])}${item.integer_points ? ' (checking every integer point)' : ' (checking every corner of the region)'}.`);
      }
      break;
    }
    case 'polygon': {
      need(item.points.length >= 2, 'a shape needs at least two points');
      out.push(plotOf(item.id, [closed(item.points).map(([x, y]) => map.toPx(x, y))], item.color, item.dashed));
      if (item.label) out.push(textAt(`${item.id}:label`, map, ...centreOf([item.points]), item.color, item.label));
      break;
    }
    case 'transform': {
      const shape = lookup.get(item.of);
      need(shape && shape.kind === 'polygon' && shape.points.length >= 2, 'the transformation needs the id of a shape to move');
      const { image, facts: about } = transformShape(shape, item.matrix);
      out.push(plotOf(item.id, [closed(image).map(([x, y]) => map.toPx(x, y))], item.color, item.dashed));
      if (item.label) out.push(textAt(`${item.id}:label`, map, ...centreOf([image]), item.color, item.label));
      facts.push(...about);
      break;
    }
    default: throw new Error(`unknown kind ${item.kind}`);
  }
  return { out, facts };
}

/**
 * @param {{axes:object, angles:'deg'|'rad', items:Array<object>}} graph
 * @param {{width:number,height:number}} imageSize
 * @returns {{ok:true, byItem:Map<string,{primitives:Array,facts:string[]}>, errors:Array<{id:string,error:string}>, map:object}
 *   | {ok:false, error:string}}
 */
function plotGraph(graph, imageSize) {
  const mapping = makeMapping(graph.axes, imageSize);
  if (!mapping.ok) return mapping;
  const { map } = mapping;
  const dp = readingPlaces(map);
  const byItem = new Map(); const errors = [];
  const lookup = new Map(graph.items.map((i) => [i.id, i]));
  for (const item of graph.items) {
    try {
      const { out, facts } = drawItem(item, map, graph.angles, dp, lookup);
      byItem.set(item.id, { primitives: out, facts });
    } catch (err) {
      errors.push({ id: item.id, error: err.message });
    }
  }
  if (!byItem.size) return { ok: false, error: errors[0]?.error || 'nothing could be drawn' };
  return { ok: true, byItem, errors, map };
}

module.exports = { plotGraph, makeMapping, sampleCurve, roots, readingPlaces };
