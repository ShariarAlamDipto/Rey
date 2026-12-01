'use strict';
// Exam-style diagram fixtures for the figure benchmark. Each is drawn like a textbook figure
// (oblique 3D projection, dashed hidden edges, labels, the question underneath) from TRUE
// coordinates, so Rey's reading and its rebuilt figure can both be scored against the truth.
// truth: lengths [a, b, value, 'derived'?], right [vertex, p, q], angles [vertex, p, q, deg],
// bearings [from, to, deg, 'derived'?]. 'derived' = true of the figure but not printed on it.

const deg = (d) => (d * Math.PI) / 180;

/** Oblique ("cabinet") projection used by textbooks: depth drawn at 30°, half length. */
function project([x, y, z], s) {
  return [x * s + y * s * 0.5 * Math.cos(deg(30)), -z * s - y * s * 0.5 * Math.sin(deg(30))];
}

function svgFigure({ points, edges, labels = [], question, scale, flat = false }) {
  const P = Object.fromEntries(Object.entries(points).map(([k, v]) => [k, flat ? [v[0] * scale, -v[1] * scale] : project(v, scale)]));
  const xs = Object.values(P).map((p) => p[0]); const ys = Object.values(P).map((p) => p[1]);
  const minX = Math.min(...xs) - 70; const minY = Math.min(...ys) - 60;
  const w = Math.max(...xs) - minX + 70; const h = Math.max(...ys) - minY + 60;
  const line = ([a, b, style]) => `<line x1="${P[a][0]}" y1="${P[a][1]}" x2="${P[b][0]}" y2="${P[b][1]}" stroke="#111" stroke-width="2.2" ${style === 'dashed' ? 'stroke-dasharray="8 6"' : ''}/>`;
  const centre = [xs.reduce((a, b) => a + b) / xs.length, ys.reduce((a, b) => a + b) / ys.length];
  const pointLabel = ([id, [x, y]]) => {
    const dx = x - centre[0]; const dy = y - centre[1]; const n = Math.hypot(dx, dy) || 1;
    return `<text x="${x + (dx / n) * 20 - 6}" y="${y + (dy / n) * 20 + 6}" font-size="20" font-style="italic" font-family="Times New Roman">${id}</text>`;
  };
  const textAt = ([a, b, text, off = 16]) => {
    const mx = (P[a][0] + P[b][0]) / 2; const my = (P[a][1] + P[b][1]) / 2;
    return `<text x="${mx + off}" y="${my + off}" font-size="17" font-family="Arial">${text}</text>`;
  };
  const north = (id) => `<line x1="${P[id][0]}" y1="${P[id][1]}" x2="${P[id][0]}" y2="${P[id][1] - 70}" stroke="#111" stroke-width="1.6" marker-end="url(#n)"/><text x="${P[id][0] - 6}" y="${P[id][1] - 76}" font-size="16" font-family="Arial">N</text>`;
  return `<div style="font:20px 'Times New Roman';padding:30px 40px;background:#fff;color:#111;width:1100px">
<svg width="${w}" height="${h}" viewBox="${minX} ${minY} ${w} ${h}"><defs><marker id="n" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,10 L5,0 L10,10 z"/></marker></defs>
${edges.map(line).join('')}${labels.filter((l) => l[0] === 'north').map((l) => north(l[1])).join('')}${labels.filter((l) => l[0] !== 'north').map(textAt).join('')}${Object.entries(P).map(pointLabel).join('')}</svg>
<p style="max-width:1000px;line-height:1.5">${question}</p></div>`;
}

const s65 = Math.sin(deg(65)); const c65 = Math.cos(deg(65));
const s150 = Math.sin(deg(150)); const c150 = Math.cos(deg(150));
const B = [8 * s65, 8 * c65, 0];
const C = [B[0] + 5 * s150, B[1] + 5 * c150, 0];

const FIXTURES = [
  {
    id: 'cuboid',
    ask: 'make a 3D version of this diagram that I can rotate',
    truth: { lengths: [['A', 'B', 8], ['B', 'C', 6], ['C', 'G', 4], ['A', 'G', Math.sqrt(116), 'derived']], right: [['B', 'A', 'C'], ['C', 'A', 'G']], angles: [], bearings: [] },
    html: svgFigure({ scale: 42,
      points: { A: [0, 0, 0], B: [8, 0, 0], C: [8, 6, 0], D: [0, 6, 0], E: [0, 0, 4], F: [8, 0, 4], G: [8, 6, 4], H: [0, 6, 4] },
      edges: [['A', 'B'], ['B', 'C'], ['C', 'D', 'dashed'], ['D', 'A', 'dashed'], ['E', 'F'], ['F', 'G'], ['G', 'H'], ['H', 'E'], ['A', 'E'], ['B', 'F'], ['C', 'G'], ['D', 'H', 'dashed'], ['A', 'G', 'dashed']],
      labels: [['A', 'B', '8 cm', 18], ['B', 'C', '6 cm', 14], ['C', 'G', '4 cm', 14]],
      question: 'ABCDEFGH is a cuboid. AB = 8 cm, BC = 6 cm and CG = 4 cm.<br>Calculate the angle between the diagonal AG and the base ABCD.' }),
  },
  {
    id: 'pyramid',
    ask: 'can you show this pyramid in 3D',
    truth: { lengths: [['A', 'B', 10], ['B', 'C', 10], ['V', 'A', 13], ['V', 'B', 13]], right: [['B', 'A', 'C']], angles: [], bearings: [] },
    html: svgFigure({ scale: 30,
      points: { A: [0, 0, 0], B: [10, 0, 0], C: [10, 10, 0], D: [0, 10, 0], V: [5, 5, Math.sqrt(169 - 50)] },
      edges: [['A', 'B'], ['B', 'C'], ['C', 'D', 'dashed'], ['D', 'A', 'dashed'], ['V', 'A'], ['V', 'B'], ['V', 'C'], ['V', 'D', 'dashed']],
      labels: [['A', 'B', '10 cm', 18], ['B', 'C', '10 cm', 14], ['V', 'A', '13 cm', -52]],
      question: 'VABCD is a pyramid with a square base ABCD of side 10 cm.<br>The vertex V is directly above the centre of the base and VA = VB = VC = VD = 13 cm.<br>Find the height of the pyramid.' }),
  },
  {
    id: 'bearings',
    ask: 'make this bearings diagram 3D so the students can see it',
    truth: { lengths: [['A', 'B', 8], ['B', 'C', 5]], right: [], angles: [], bearings: [['A', 'B', 65], ['B', 'C', 150]] },
    html: svgFigure({ scale: 48, flat: true,
      points: { A: [0, 0, 0], B, C },
      edges: [['A', 'B'], ['B', 'C'], ['A', 'C', 'dashed']],
      labels: [['north', 'A'], ['north', 'B'], ['A', 'B', '8 km', -46], ['B', 'C', '5 km', 14]],
      question: 'A ship sails 8 km from A to B on a bearing of 065°.<br>It then sails 5 km from B to C on a bearing of 150°.<br>Calculate the distance AC and the bearing of C from A.' }),
  },
  {
    id: 'elevation',
    ask: 'show this as a 3D model I can rotate',
    truth: { lengths: [['P', 'T', 25], ['A', 'P', 60]], right: [['P', 'A', 'T']], angles: [['B', 'P', 'T', 29]], bearings: [['P', 'A', 180, 'derived'], ['P', 'B', 90, 'derived']] },
    html: svgFigure({ scale: 6.5,
      points: { P: [0, 0, 0], T: [0, 0, 25], A: [0, -60, 0], B: [45, 0, 0] },
      edges: [['P', 'T'], ['A', 'P'], ['P', 'B'], ['A', 'T', 'dashed'], ['B', 'T', 'dashed'], ['A', 'B']],
      labels: [['P', 'T', '25 m', 10], ['A', 'P', '60 m', 14]],
      question: 'PT is a vertical mast of height 25 m standing at P on horizontal ground.<br>A is 60 m due south of P and B is due east of P. The angle of elevation of T from B is 29°.<br>Calculate the angle of elevation of T from A, and the distance AB.' }),
  },
  {
    // The question the owner reported: the floor must be level and the working mark-scheme style.
    id: 'mast',
    ask: 'draw me this as a 3d model',
    truth: { lengths: [['A', 'B', 45], ['A', 'X', 2000], ['A', 'Y', 255.21, 'derived']], right: [['A', 'Y', 'B'], ['A', 'X', 'B']], angles: [['Y', 'A', 'B', 10]], bearings: [['A', 'Y', 320], ['A', 'X', 270, 'derived']],
      answer: /0?83\.9|0?84(?:\.0)?°/ },
    html: svgFigure({ scale: 0.16,
      points: { A: [0, 0, 0], B: [0, 0, 450], X: [-2000, 0, 0], Y: [-700, 830, 0] },
      edges: [['A', 'B'], ['A', 'X'], ['A', 'Y'], ['Y', 'B', 'dashed'], ['X', 'Y', 'dashed']],
      labels: [['A', 'B', '45 m', 10], ['A', 'X', '2000 m', 14]],
      question: 'AB is a vertical mast of height 45 m standing at A on horizontal ground. X is 2000 m due west of A.<br>Y is a point on the ground on a bearing of 320° from A. The angle of elevation of B from Y is 10°.<br>Diagram NOT accurately drawn. Calculate the bearing of Y from X. Give your answer to 1 decimal place.' }),
  },
  {
    id: 'prism',
    ask: 'make a rotatable 3D version of this',
    truth: { lengths: [['A', 'B', 6], ['B', 'C', 8], ['C', 'F', 15]], right: [['B', 'A', 'C']], angles: [], bearings: [] },
    html: svgFigure({ scale: 22,
      points: { A: [0, 0, 6], B: [0, 0, 0], C: [8, 0, 0], D: [0, 15, 6], E: [0, 15, 0], F: [8, 15, 0] },
      edges: [['A', 'B'], ['B', 'C'], ['C', 'A'], ['D', 'E', 'dashed'], ['E', 'F', 'dashed'], ['F', 'D'], ['A', 'D'], ['B', 'E', 'dashed'], ['C', 'F']],
      labels: [['A', 'B', '6 cm', -50], ['B', 'C', '8 cm', 14], ['C', 'F', '15 cm', 14]],
      question: 'The diagram shows a triangular prism. Triangle ABC has a right angle at B.<br>AB = 6 cm, BC = 8 cm and the length CF = 15 cm.<br>Calculate the length of AF.' }),
  },
  {
    id: 'triangle',
    ask: 'make a 3D version of this triangle so I can turn it',
    truth: { lengths: [['A', 'B', 5], ['B', 'C', 12], ['A', 'C', 13, 'derived']], right: [['B', 'A', 'C']], angles: [], bearings: [] },
    html: svgFigure({ scale: 34, flat: true,
      points: { A: [0, 5, 0], B: [0, 0, 0], C: [12, 0, 0] },
      edges: [['A', 'B'], ['B', 'C'], ['C', 'A']],
      labels: [['A', 'B', '5 cm', -50], ['B', 'C', '12 cm', 14]],
      question: 'ABC is a right-angled triangle with the right angle at B. AB = 5 cm and BC = 12 cm.<br>Find angle ACB.' }),
  },
];

module.exports = { FIXTURES };
