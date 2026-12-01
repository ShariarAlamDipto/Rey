'use strict';
// Renders a diagram computed by Rey ({width, height, elements}, see src/main/graph/graph-figure.js)
// as SVG: DOM nodes in renderers, escaped SVG text for PDFs. Only whitelisted shapes and
// attributes are produced, numbers are coerced, and text is always text. UMD like math-tex.js.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ReyDrawing = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  const NS = 'http://www.w3.org/2000/svg';
  const INK = { red: '#d61f3c', blue: '#1d4ed8', green: '#13803f', purple: '#7a22ce' };
  const ink = (c) => INK[c] || INK.red;
  const n = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 10) / 10 : 0);
  const PATH = /^[MLZ0-9.,\s-]*$/; // only straight-line path commands with numbers
  const MAX_ELEMENTS = 4000;

  /** The drawing as a list of {tag, attrs, text?} nodes inside one <svg>. */
  function nodes(drawing) {
    const out = [{ tag: 'rect', attrs: { x: 0, y: 0, width: n(drawing.width), height: n(drawing.height), rx: 8, fill: '#ffffff' } }];
    const cross = (x, y, color) => ({ tag: 'path', attrs: { d: `M${n(x) - 4},${n(y) - 4} L${n(x) + 4},${n(y) + 4} M${n(x) - 4},${n(y) + 4} L${n(x) + 4},${n(y) - 4}`, stroke: ink(color), 'stroke-width': 2, fill: 'none' } });
    for (const e of (drawing.elements || []).slice(0, MAX_ELEMENTS)) {
      if (e.t === 'line') {
        out.push({ tag: 'line', attrs: { x1: n(e.x1), y1: n(e.y1), x2: n(e.x2), y2: n(e.y2), stroke: e.role === 'axis' ? '#1f1b16' : '#e4ddd2', 'stroke-width': e.role === 'axis' ? 1.2 : 0.7 } });
      } else if (e.t === 'fill' && PATH.test(e.d || '')) {
        out.push({ tag: 'path', attrs: { d: e.d, fill: ink(e.color), 'fill-opacity': 0.2, stroke: 'none' } });
      } else if (e.t === 'path' && PATH.test(e.d || '')) {
        out.push({ tag: 'path', attrs: { d: e.d, stroke: ink(e.color), 'stroke-width': e.dashed ? 1.5 : 2, fill: 'none', ...(e.dashed ? { 'stroke-dasharray': '6 4' } : {}), 'stroke-linejoin': 'round' } });
      } else if (e.t === 'cross') {
        out.push(cross(e.x, e.y, e.color));
        if (e.label) out.push({ tag: 'text', attrs: { x: n(e.x) + 7, y: n(e.y) - 7, 'font-size': 10, fill: ink(e.color) }, text: String(e.label).slice(0, 40) });
      } else if (e.t === 'text') {
        const tag = e.role === 'tag';
        const coloured = tag || e.role === 'note'; // region/shape names and point labels take their item's ink
        out.push({ tag: 'text', attrs: { x: n(e.x), y: n(e.y), 'text-anchor': ['start', 'middle', 'end'].includes(e.anchor) ? e.anchor : 'start',
          'font-size': tag ? 16 : 10, 'font-weight': tag ? 600 : 400, 'font-style': e.role === 'axisname' ? 'italic' : 'normal', fill: coloured ? ink(e.color) : '#5e554a' }, text: String(e.text).slice(0, 40) });
      }
    }
    return out;
  }

  const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function toSvgString(drawing) {
    const body = nodes(drawing).map((d) => {
      const attrs = Object.entries(d.attrs).map(([k, v]) => ` ${k}="${escape(v)}"`).join('');
      return d.text !== undefined ? `<${d.tag}${attrs}>${escape(d.text)}</${d.tag}>` : `<${d.tag}${attrs}/>`;
    }).join('');
    return `<svg xmlns="${NS}" viewBox="0 0 ${n(drawing.width)} ${n(drawing.height)}" width="${n(drawing.width)}" height="${n(drawing.height)}" font-family="Instrument Sans, Segoe UI, sans-serif">${body}</svg>`;
  }

  function toSvgElement(drawing, doc) {
    const svg = doc.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${n(drawing.width)} ${n(drawing.height)}`);
    svg.setAttribute('role', 'img');
    for (const d of nodes(drawing)) {
      const node = doc.createElementNS(NS, d.tag);
      for (const [k, v] of Object.entries(d.attrs)) node.setAttribute(k, String(v));
      if (d.text !== undefined) node.textContent = d.text;
      svg.appendChild(node);
    }
    return svg;
  }

  return { toSvgString, toSvgElement, nodes };
}));
