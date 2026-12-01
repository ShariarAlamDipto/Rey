'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { transformShape, describeMatrix, area } = require('../src/main/graph/graph-transform');

const name = (m) => describeMatrix(m).name;

test('standard IGCSE matrices are named in exam wording', () => {
  assert.strictEqual(name([[0, -1], [1, 0]]), 'a rotation of 90° anticlockwise about the origin');
  assert.strictEqual(name([[0, 1], [-1, 0]]), 'a rotation of 90° clockwise about the origin');
  assert.match(name([[-1, 0], [0, -1]]), /^a rotation of 180° about the origin/);
  assert.strictEqual(name([[1, 0], [0, -1]]), 'a reflection in the x-axis');
  assert.strictEqual(name([[-1, 0], [0, 1]]), 'a reflection in the y-axis');
  assert.strictEqual(name([[0, 1], [1, 0]]), 'a reflection in the line y = x');
  assert.strictEqual(name([[0, -1], [-1, 0]]), 'a reflection in the line y = −x');
  assert.strictEqual(name([[3, 0], [0, 3]]), 'an enlargement, scale factor 3, centre the origin');
  assert.strictEqual(name([[2, 0], [0, 1]]), 'a stretch, scale factor 2, parallel to the x-axis, with the y-axis invariant');
  assert.strictEqual(name([[1, 0], [0, 3]]), 'a stretch, scale factor 3, parallel to the y-axis, with the x-axis invariant');
  assert.strictEqual(name([[1, 2], [0, 1]]), 'a shear, shear factor 2, with the x-axis invariant');
  assert.match(name([[2, 1], [1, 1]]), /not a single standard/);
  const r60 = [[Math.cos(Math.PI / 3), -Math.sin(Math.PI / 3)], [Math.sin(Math.PI / 3), Math.cos(Math.PI / 3)]];
  assert.strictEqual(name(r60), 'a rotation of 60° anticlockwise about the origin');
});

test('the image, the determinant and the area agree', () => {
  const tri = { points: [[1, 1], [3, 1], [1, 2]] };
  const { image, facts } = transformShape(tri, [[2, 0], [0, 3]]);
  assert.deepStrictEqual(image, [[2, 3], [6, 3], [2, 6]]);
  assert.match(facts[1], /\(2, 3\), \(6, 3\), \(2, 6\)/);
  assert.match(facts[2], /determinant is 6, so areas are multiplied by 6/);
  assert.match(facts[3], /object has area 1 and the image 6/);
  assert.strictEqual(area(image), 6 * area(tri.points));
});

test('a reflection flips the shape; a singular matrix flattens it', () => {
  assert.match(describeMatrix([[1, 0], [0, -1]]).areaNote, /flipped over/);
  assert.match(describeMatrix([[1, 2], [2, 4]]).areaNote, /determinant is 0/);
  assert.throws(() => transformShape({ points: [[0, 0]] }, [[1, 2, 3]]), /2x2 matrix/);
});
