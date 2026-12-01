'use strict';
const { sanitizeVisual } = require('./visual-schema');
function compileRecipeRequest(question) {
  if (typeof question !== 'string' || question.length > 150) return null;
  const q = question.toLowerCase().trim().replace(/[.!]$/, '');
  const plate = /^(?:please )?(?:draw|create|show|make)(?: me)? (?:a )?(?:(?:3d|rotatable) )?(?:plate|block) with (?:a )?(?:centered |central )?(?:circular )?(?:through[- ]?)?hole$/.test(q);
  const triangle = /^(?:(?:please )?(?:draw|create|show|make)(?: me)? )?(?:a )?(?:(?:3d|rotatable) )?right(?:[ -](?:angle|angled))? triangle$/.test(q);
  if (!plate && !triangle) return null;
  const is3d = plate || /\b(3d|rotatable)\b/.test(q);
  const object = { id: plate ? 'plate' : 'right_triangle', shape: plate ? 'extrusion' : 'polygon', x: 0, y: 0, z: 0, w: 2, h: 2, d: 0.25, rx: 0, ry: 0, rz: 0, color: '#60a5fa', label: plate ? 'Plate with through-hole' : 'Right triangle', animate: 'none',
    profile: plate ? [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] : [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5]],
    holes: plate ? [Array.from({ length: 64 }, (_, i) => [0.2 * Math.cos(i * Math.PI / 32), 0.2 * Math.sin(i * Math.PI / 32)])] : [], start: [], end: [] };
  if (!is3d) Object.assign(object, { x: 0.5, y: 0.5, w: 0.45, h: 0.45 * 1000 / 700 });
  const visual = sanitizeVisual({ kind: is3d ? '3d' : 'diagram', title: object.label, basis: 'exact', assumptions: [plate ? 'Illustrative scene units; the circular edge is tessellated.' : 'Equal legs chosen because no lengths were specified.'], objects: [object], constraints: [] });
  return { beats: [{ say: plate ? 'Here is a rotatable plate with an actual hole through it.' : `Here is a right triangle with two equal legs.${is3d ? ' Drag to rotate it.' : ''}`, marks: [], focus: [] }], details: 'Constructed locally from validated geometry.', task: '', visual };
}
module.exports = { compileRecipeRequest };
