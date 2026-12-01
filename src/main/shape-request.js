'use strict';
// Small, conservative local compiler for explicit mathematical shape requests.
// Context-dependent/screen-derived instructions always go to the vision provider.
const { sanitizeVisual, cleanColor } = require('./visual-schema');
const { stripLeadIn } = require('./spoken');

const SHAPES = { 'triangular prism': 'triangularPrism', triangle: 'triangle', square: 'square', circle: 'circle', cube: 'cube', sphere: 'sphere', box: 'box', cylinder: 'cylinder', cone: 'cone' };
const COLORS = ['#60a5fa', '#fbbf24', '#4ade80', '#f472b6'];

function compileShapeRequest(question) {
  if (typeof question !== 'string' || question.length > 500) return null;
  // Spoken lead-ins ("okay, can you please draw…") are not part of the request.
  let q = stripLeadIn(question).replace(/3-d/g, '3d').replace(/2-d/g, '2d');
  if (/\b(this|that|screen|screenshot|image|photo|like|from|instead|not|without|explain|change|move|resize)\b|don['’]t/.test(q)) return null;
  const verb = /^(?:please\s+)?(?:draw|show|create|make|render|generate)(?:\s+me)?\s+/;
  if (!verb.test(q)) return null;
  q = q.replace(verb, '');
  const matches = [...q.matchAll(/\b(triangular prism|triangle|square|circle|cube|sphere|box|cylinder|cone)\b/g)];
  if (!matches.length || matches.length > 4) return null;
  const remaining = q.replace(/\b(triangular prism|triangle|square|circle|cube|sphere|box|cylinder|cone)\b/g, '')
    .replace(/\b(a|an|the|perfect|regular|equilateral|flat|2d|3d|rotatable|and|plus|side|by|together|in|please|shapes?|models?|objects?|red|orange|yellow|green|teal|blue|purple|pink|white|gray|grey|black|brown)\b/g, '')
    .replace(/[\s,!.&+;-]/g, '');
  if (remaining) return null; // Unsupported constraints must not be silently ignored.
  const is3d = /\b(3d|rotatable)\b/.test(q) || matches.some((m) => !['triangle', 'square', 'circle'].includes(m[1]));
  const objects = matches.map((m, i) => {
    const prefix = q.slice(i ? matches[i - 1].index + matches[i - 1][0].length : 0, m.index).split(/\band\b|\bplus\b|[,;&+]/).at(-1);
    const suffix = q.slice(m.index + m[0].length, matches[i + 1]?.index ?? q.length).split(/\band\b|\bplus\b|[,;&+]/)[0];
    const color = `${prefix} ${suffix}`.match(/\b(red|orange|yellow|green|teal|blue|purple|pink|white|gray|grey|black|brown)\b/)?.[0];
    const shape = SHAPES[m[1]];
    return { id: `${shape}_${i + 1}`, shape,
      x: is3d ? (i - (matches.length - 1) / 2) * 1.65 : (i + 0.5) / matches.length,
      y: is3d ? 0 : 0.5, z: 0,
      w: is3d ? 1.2 : Math.min(0.36, 0.72 / matches.length), h: 1, d: 0.6,
      rx: 0, ry: 0, rz: 0, color: color ? cleanColor(color) : COLORS[i],
      label: m[1].replace(/^./, (s) => s.toUpperCase()), animate: 'none' };
  });
  const visual = sanitizeVisual({ kind: is3d ? '3d' : 'diagram', title: objects.map((o) => o.label).join(' + '), basis: 'exact', assumptions: [], objects });
  if (!visual) return null;
  const triangle = objects.some((o) => o.shape === 'triangle' || o.shape === 'triangularPrism');
  const say = `${is3d ? 'Drag to rotate these exact shapes.' : 'Here are the exact shapes.'}${triangle ? ' The triangle has three equal sides.' : ''}`;
  return { beats: [{ say, marks: [], focus: [] }], details: 'Constructed locally from mathematical geometry; no model request or desktop action was needed.', task: '', visual };
}

module.exports = { compileShapeRequest };
