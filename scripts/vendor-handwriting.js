'use strict';
// Builds Rey's handwriting font (src/main/handwriting-font.json) from the hersheytext package
// (MIT; fonts SIL OFL / public domain): EMS Tech, a single-stroke version of Architects
// Daughter, plus Greek letters from Hershey Greek 1-stroke and a few hand-made maths symbols.
// Single strokes mean every letter can be drawn in with a pen, like real handwriting.
// Usage: node scripts/vendor-handwriting.js   (re-run only when changing fonts)
const fs = require('node:fs');
const path = require('node:path');

const PKG = path.dirname(require.resolve('hersheytext/package.json'));
const OUT = path.join(__dirname, '..', 'src', 'main', 'handwriting-font.json');

const svg = fs.readFileSync(path.join(PKG, 'svg_fonts', 'EMSTech.svg'), 'utf8');
const hershey = JSON.parse(fs.readFileSync(path.join(PKG, 'hersheytext.json'), 'utf8'));

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (_, e) => (e[0] === '#'
  ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
  : ENTITIES[e] || ''));

/** SVG path data with M/L (and the endpoints of any curve) -> strokes of [x,y,x,y,...]. */
function parseStrokes(d) {
  const strokes = [];
  let cur = null;
  for (const [, cmd, args] of d.matchAll(/([MLCSQT])([^MLCSQTmlcsqtZz]*)/g)) {
    const n = (args.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) || []).map(Number);
    const step = cmd === 'C' ? 6 : cmd === 'S' || cmd === 'Q' ? 4 : 2;
    for (let i = 0; i + step <= n.length; i += step) {
      const x = Math.round(n[i + step - 2]); const y = Math.round(n[i + step - 1]);
      if (cmd === 'M' && i === 0) { cur = [x, y]; strokes.push(cur); } else if (cur) cur.push(x, y);
    }
  }
  return strokes.filter((s) => s.length >= 4);
}

const glyphs = {};
for (const m of svg.matchAll(/<glyph\s+unicode="([^"]*)"[^>]*?horiz-adv-x="([^"]*)"(?:\s+d="([^"]*)")?/g)) {
  const ch = decode(m[1]);
  if ([...ch].length !== 1) continue;
  glyphs[ch] = { w: Math.round(Number(m[2])), s: m[3] ? parseStrokes(m[3]) : [] };
}

// Hershey (y down, baseline 22, cap height 21) scaled to EMS Tech (y up, cap height ~677).
const CAP = 677;
const K = CAP / 21;
function fromHershey(fontKey, ascii) {
  const g = hershey[fontKey].chars[ascii.charCodeAt(0) - 33];
  const strokes = [];
  for (const part of g.d.split('M').filter(Boolean)) {
    const nums = part.replace(/L/g, ' ').match(/-?\d+(?:\.\d+)?/g).map(Number);
    const s = [];
    for (let i = 0; i + 1 < nums.length; i += 2) s.push(Math.round(nums[i] * K + 40), Math.round((22 - nums[i + 1]) * K));
    if (s.length >= 4) strokes.push(s);
  }
  return { w: Math.round(Number(g.o) * 2 * K + 80), s: strokes };
}
const GREEK = { α: 'a', β: 'b', γ: 'g', δ: 'd', ε: 'e', θ: 'q', λ: 'l', μ: 'm', π: 'p', ρ: 'r', σ: 's', τ: 't', φ: 'f', ω: 'w', Δ: 'D', Σ: 'S', Ω: 'W', Φ: 'F', Θ: 'Q' };
for (const [ch, ascii] of Object.entries(GREEK)) glyphs[ch] = fromHershey('greek', ascii);

// Hand-made symbols in EMS units (baseline 0, x-height ~445, cap ~677), drawn as a pen would.
const wave = (y) => [60, y, 140, y + 50, 240, y + 10, 330, y - 30, 420, y + 20];
const MADE = {
  '√': { w: 560, s: [[30, 300, 110, 350, 210, 10, 330, 740, 560, 740]] },
  '≈': { w: 480, s: [wave(330), wave(170)] },
  '≠': { w: 560, s: [[80, 330, 480, 340], [80, 170, 480, 180], [380, 470, 180, 20]] },
  '≤': { w: 540, s: [[460, 560, 90, 380, 460, 230], [90, 100, 460, 110]] },
  '≥': { w: 540, s: [[90, 560, 460, 380, 90, 230], [90, 100, 460, 110]] },
  '→': { w: 640, s: [[50, 260, 580, 270], [440, 380, 580, 270, 440, 160]] },
  '←': { w: 640, s: [[590, 260, 60, 270], [200, 380, 60, 270, 200, 160]] },
  '⇒': { w: 660, s: [[50, 330, 520, 335], [50, 190, 520, 195], [420, 450, 600, 262, 420, 80]] },
  '↔': { w: 720, s: [[60, 265, 660, 265], [200, 380, 60, 265, 200, 150], [520, 380, 660, 265, 520, 150]] },
  '∞': { w: 720, s: [[360, 260, 280, 360, 160, 380, 80, 300, 90, 200, 180, 140, 280, 170, 360, 260, 440, 350, 540, 380, 630, 320, 640, 210, 560, 140, 440, 160, 360, 260]] },
  '∠': { w: 600, s: [[520, 560, 70, 20, 560, 25]] },
  '△': { w: 620, s: [[310, 600, 60, 30, 560, 30, 310, 600]] },
  '⊥': { w: 560, s: [[280, 620, 280, 30], [60, 30, 500, 30]] },
  '∥': { w: 360, s: [[130, 650, 120, 20], [260, 650, 250, 20]] },
  '∴': { w: 460, s: [[220, 330, 236, 316, 222, 302, 210, 318, 220, 330], [100, 100, 116, 86, 102, 72, 90, 88, 100, 100], [340, 100, 356, 86, 342, 72, 330, 88, 340, 100]] },
  '∫': { w: 380, s: [[330, 760, 270, 790, 220, 750, 190, 400, 170, 20, 120, -60, 60, -40]] },
  '✓': { w: 600, s: [[60, 300, 200, 120, 250, 40, 330, 230, 560, 640]] },
  '✗': { w: 560, s: [[90, 560, 470, 40], [460, 580, 100, 30]] },
  '✔': null,
  '✘': null,
  '−': glyphs['-'],
  '′': glyphs["'"],
  '’': glyphs["'"],
  '‘': glyphs["'"],
  '“': glyphs['"'],
  '”': glyphs['"'],
};
// Hershey's theta is the curly script form; a teacher writes an oval with a bar.
const oval = [];
for (let i = 0; i <= 20; i++) { const t = Math.PI / 2 + (i / 20) * Math.PI * 2.05; oval.push(Math.round(230 + Math.cos(t) * 160), Math.round(340 + Math.sin(t) * 335)); }
MADE['θ'] = { w: 500, s: [oval, [85, 345, 380, 350]] };
MADE['✔'] = MADE['✓'];
MADE['✘'] = MADE['✗'];
Object.assign(glyphs, MADE);

const font = {
  name: 'EMS Tech + Hershey Greek (via hersheytext 2.0.0)',
  license: 'EMS Tech: SIL Open Font License 1.1 (Sheldon B. Michaels, from Architects Daughter by Kimberly Geswein). Hershey data: public domain. hersheytext: MIT.',
  cap: CAP, xHeight: 445, descent: 420, ascent: 820,
  glyphs,
};
fs.writeFileSync(OUT, JSON.stringify(font));
process.stdout.write(`wrote ${path.relative(process.cwd(), OUT)}: ${Object.keys(glyphs).length} glyphs, ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB\n`);
