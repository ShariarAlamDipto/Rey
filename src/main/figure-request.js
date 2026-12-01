'use strict';
// When a question should rebuild an on-screen diagram as an exact 3D figure.

// "Visualize that" / "draw a diagram" is a diagram, not a 3D rebuild: only 3D words count here.
const WANTS_MODEL = /\b(3d|3-d|three[- ]d(?:imensional)?|rotat\w*|turn it|spin|model|in 3d|solid)\b/i;
const MEANS_SOURCE = /\b(this|that|these|those|diagram|figure|question|shape|picture|image|drawing|sketch|screen|it)\b/i;

/**
 * @param {string} question
 * @param {{hasImage:boolean, figureOpen:boolean, writing?:boolean}} ctx
 * @returns {boolean}
 */
function wantsFigure(question, { hasImage, figureOpen, writing = false }) {
  const q = String(question || '');
  if (writing) return false; // "write the steps on the screen" is handwriting, even with a figure open
  if (figureOpen) return true; // follow-ups and edits about the open figure ("show the diagonal AG")
  return hasImage && WANTS_MODEL.test(q) && MEANS_SOURCE.test(q);
}

// Maths symbols read aloud ("AY = 45 / tan 10°" -> "AY equals 45 over tan 10 degrees").
const SPOKEN_SYMBOLS = [[/⇒|=>/g, ', so '], [/≈/g, ' is about '], [/=/g, ' equals '], [/×/g, ' times '], [/÷|\//g, ' over '],
  [/[−-](?=\s*\d|\s)/g, ' minus '], [/\+/g, ' plus '], [/²/g, ' squared'], [/√/g, 'root '], [/°/g, ' degrees'], [/⁻¹/g, ' inverse '], [/\s+/g, ' '], [/ ,/g, ',']];
const spokenWorking = (line) => SPOKEN_SYMBOLS.reduce((s, [re, to]) => s.replace(re, to), line).trim();

/** Spoken lines for a figure reply: its explanation, the mark-scheme steps, then what Rey checked. */
function figureBeats(figure, summary, repairUsed) {
  const beats = [
    ...figure.explanation.map((s) => ({ say: s.say, marks: [], focus: s.focus })),
    ...(figure.solution || []).map((s) => ({ say: spokenWorking(s.working), marks: [], focus: s.focus })),
  ];
  const note = figure.unreadable.length
    ? `I couldn't read ${figure.unreadable.length === 1 ? 'one part' : `${figure.unreadable.length} parts`} of the diagram, so please check the list.`
    : '';
  beats.push({ say: `${summary}${repairUsed ? ' I had to correct my first attempt to get there.' : ''} ${note}`.trim(), marks: [], focus: [] });
  return beats;
}

/** The written reply: the working laid out like a mark scheme, then every check and note. */
function figureDetails(figure, report) {
  const steps = (figure.solution || []).map((s, i) => `${i + 1}. ${s.working}${s.marks ? `  [${s.marks}]` : ''}`);
  return [
    ...(steps.length ? ['Working (mark scheme):', ...steps, ''] : []),
    ...report.checks.map((c) => `${c.ok ? '✓' : '✗'} ${c.text} — ${c.detail}`),
    ...figure.assumptions.map((a) => `≈ Assumed: ${a}`),
    ...figure.unreadable.map((a) => `? Could not read: ${a}`),
  ].join('\n');
}


module.exports = { wantsFigure, figureBeats, figureDetails, spokenWorking };
