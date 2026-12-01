'use strict';
// Matrix transformations of shapes (IGCSE 0580/0606, IAL FP1): Rey maps every vertex itself,
// names the transformation from the matrix (rotation, reflection, enlargement, stretch, shear)
// and states how areas change, so the description never depends on the model's arithmetic.

const TOL = 1e-9;
const eq = (a, b) => Math.abs(a - b) < 1e-9;
const nice = (v) => { const r = Math.round(v * 1000) / 1000; return String(Object.is(r, -0) ? 0 : r); };
const point = ([x, y]) => `(${nice(x)}, ${nice(y)})`;

function check2x2(m) {
  if (!Array.isArray(m) || m.length !== 2 || m.some((r) => !Array.isArray(r) || r.length !== 2 || r.some((v) => typeof v !== 'number' || !Number.isFinite(v)))) {
    throw new Error('the transformation needs a 2x2 matrix of numbers');
  }
  return m;
}

/** Image of points under a 2x2 matrix: (x, y) -> M (x, y)^T. */
function transformPoints(m, pts) {
  const [[a, b], [c, d]] = check2x2(m);
  return pts.map(([x, y]) => [a * x + b * y, c * x + d * y]);
}

/** Shoelace area of a polygon (absolute). */
function area(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i]; const [x2, y2] = pts[(i + 1) % pts.length]; s += x1 * y2 - x2 * y1; }
  return Math.abs(s) / 2;
}

function angleName(deg) {
  const d = ((Math.round(deg * 1e6) / 1e6 % 360) + 360) % 360;
  if (eq(d, 180)) return 'a rotation of 180° about the origin';
  if (d > 180) return `a rotation of ${nice(360 - d)}° clockwise about the origin`;
  return `a rotation of ${nice(d)}° anticlockwise about the origin`;
}

function mirrorName(deg) {
  const d = ((Math.round(deg * 1e6) / 1e6 % 180) + 180) % 180;
  if (eq(d, 0)) return 'the x-axis';
  if (eq(d, 90)) return 'the y-axis';
  if (eq(d, 45)) return 'the line y = x';
  if (eq(d, 135)) return 'the line y = −x';
  return `the line y = ${nice(Math.tan((d * Math.PI) / 180))}x`;
}

/** The single standard transformation a 2x2 matrix represents, in exam wording. */
function describeMatrix(m) {
  const [[a, b], [c, d]] = check2x2(m);
  const det = a * d - b * c;
  const orthogonal = eq(a * a + c * c, 1) && eq(b * b + d * d, 1) && eq(a * b + c * d, 0);
  let name;
  if (eq(a, 1) && eq(d, 1) && eq(b, 0) && eq(c, 0)) name = 'the identity (every point stays where it is)';
  else if (eq(b, 0) && eq(c, 0) && eq(a, d)) name = eq(a, -1) ? 'a rotation of 180° about the origin (an enlargement, scale factor −1, centre the origin)' : `an enlargement, scale factor ${nice(a)}, centre the origin`;
  else if (orthogonal && eq(det, 1)) name = angleName((Math.atan2(c, a) * 180) / Math.PI);
  else if (orthogonal && eq(det, -1)) name = `a reflection in ${mirrorName((Math.atan2(c, a) * 180) / Math.PI / 2)}`;
  else if (eq(b, 0) && eq(c, 0) && eq(d, 1)) name = `a stretch, scale factor ${nice(a)}, parallel to the x-axis, with the y-axis invariant`;
  else if (eq(b, 0) && eq(c, 0) && eq(a, 1)) name = `a stretch, scale factor ${nice(d)}, parallel to the y-axis, with the x-axis invariant`;
  else if (eq(a, 1) && eq(d, 1) && eq(c, 0)) name = `a shear, shear factor ${nice(b)}, with the x-axis invariant`;
  else if (eq(a, 1) && eq(d, 1) && eq(b, 0)) name = `a shear, shear factor ${nice(c)}, with the y-axis invariant`;
  else name = 'not a single standard transformation (it is a combination of transformations)';
  const areaNote = Math.abs(det) < TOL
    ? 'Its determinant is 0, so the shape is squashed onto a line and has no area.'
    : `Its determinant is ${nice(det)}, so ${eq(Math.abs(det), 1) ? 'areas stay the same' : `areas are multiplied by ${nice(Math.abs(det))}`}${det < 0 ? ' and the shape is flipped over' : ''}.`;
  return { name, det, areaNote };
}

/**
 * @param {{points:Array<[number,number]>}} shape the object
 * @param {number[][]} matrix 2x2
 * @returns {{image:Array<[number,number]>, facts:string[]}}
 */
function transformShape(shape, matrix) {
  const image = transformPoints(matrix, shape.points);
  const { name, areaNote, det } = describeMatrix(matrix);
  const facts = [
    `The matrix is ${name}.`,
    `The image has vertices ${image.map(point).join(', ')}.`,
    areaNote,
  ];
  if (shape.points.length >= 3 && Math.abs(det) > TOL) facts.push(`Area check: the object has area ${nice(area(shape.points))} and the image ${nice(area(image))}.`);
  return { image, facts };
}

module.exports = { transformPoints, transformShape, describeMatrix, area, point };
