'use strict';
// Rey's handwriting: lays text out as single pen strokes (src/main/handwriting-font.json,
// built by scripts/vendor-handwriting.js from the hersheytext package) so the overlay can
// write it in stroke by stroke. Supports line breaks, word wrap, x^2 / x^{n+1} superscripts
// and a_1 / a_{12} subscripts. Pure functions: no Electron here.

const FONT = require('./handwriting-font.json');
const { emptyGrid, blocked, findSpace, overlaps, GAP } = require('./writing-space');

const MAX_CHARS = 400;
const MIN_SIZE = 12;
const SCRIPT_SCALE = 0.62;
const LINE_GAP = 0.62;     // extra space between lines, in cap heights
const TRACKING = 40;       // font units added between letters (EMS Tech runs tight)
const SPACE = 300;         // font units for a space
const FALLBACK = '?';

/** Cleans model text: printable characters and line breaks only, "\n" written out counts. */
function cleanWriting(text) {
  return String(text || '')
    .replace(/\\n/g, '\n')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
    .replace(/[⋯…]/g, '...')
    .replace(/[ \t]+/g, ' ')
    .split('\n').map((l) => l.trim()).join('\n')
    .trim()
    .slice(0, MAX_CHARS);
}

// Unicode super/subscripts (x⁻¹, a₀, …) are written as raised/lowered characters: the pen
// font has no strokes for most of them (they used to come out as "?").
const SUPERSCRIPTS = Object.freeze(Object.fromEntries([...'⁰¹²³⁴⁵⁶⁷⁸⁹'].map((c, i) => [c, String(i)]).concat([['⁺', '+'], ['⁻', '-'], ['⁼', '='], ['⁽', '('], ['⁾', ')'], ['ⁿ', 'n']])));
const SUBSCRIPTS = Object.freeze(Object.fromEntries([...'₀₁₂₃₄₅₆₇₈₉'].map((c, i) => [c, String(i)]).concat([['₊', '+'], ['₋', '-'], ['₌', '='], ['₍', '('], ['₎', ')']])));

/**
 * Splits one line into runs of {text, script} where script is 0 (normal), 1 (raised) or -1
 * (lowered). "x^2", "x^{n+1}", "a_1", "a_{12}". A lone ^ or _ is kept as written.
 */
function scriptRuns(line) {
  const runs = [];
  const push = (text, script) => {
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && last.script === script) last.text += text; else runs.push({ text, script });
  };
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (SUPERSCRIPTS[ch]) { push(SUPERSCRIPTS[ch], 1); continue; }
    if (SUBSCRIPTS[ch]) { push(SUBSCRIPTS[ch], -1); continue; }
    if ((ch === '^' || ch === '_') && i + 1 < line.length && line[i + 1] !== ' ') {
      const script = ch === '^' ? 1 : -1;
      if (line[i + 1] === '{') {
        const end = line.indexOf('}', i + 2);
        if (end > i + 1) { push(line.slice(i + 2, end), script); i = end; continue; }
      }
      // A bare script takes one number (with sign) or one letter/symbol.
      const m = line.slice(i + 1).match(/^(-?\d+(?:\.\d+)?|.)/u);
      push(m[1], script);
      i += m[1].length;
      continue;
    }
    push(ch, 0);
  }
  return runs;
}

/** Deterministic wobble so the same text always looks the same. */
function makeRandom(seed) {
  let s = (Math.abs(Math.round(seed)) % 2147483646) + 1;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; };
}

const glyphFor = (ch) => FONT.glyphs[ch] || (ch === ' ' ? null : FONT.glyphs[FALLBACK]);
const advance = (ch) => (ch === ' ' ? SPACE : (glyphFor(ch).w + TRACKING));

/** Width (font units at full size) of runs. */
const runsWidth = (runs) => runs.reduce((w, r) => w + [...r.text].reduce((a, ch) => a + advance(ch), 0) * (r.script ? SCRIPT_SCALE : 1), 0);

/** Word-wraps one source line into several so each fits maxUnits (font units). */
function wrapLine(line, maxUnits) {
  if (!Number.isFinite(maxUnits) || runsWidth(scriptRuns(line)) <= maxUnits) return [line];
  const out = [];
  let cur = '';
  for (const word of line.split(' ')) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && runsWidth(scriptRuns(next)) > maxUnits) { out.push(cur); cur = word; } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Lays out handwriting.
 * @param {string} text
 * @param {{ size?:number, maxWidth?:number, seed?:number }} [opts] size = capital-letter height in px
 * @returns {{ strokes:number[][][], width:number, height:number, lines:string[], missing:string[], size:number }}
 *   strokes are polylines [[x,y],...] in px with the block's top-left at 0,0.
 */
function layoutHandwriting(text, { size = 26, maxWidth = Infinity, seed = 7 } = {}) {
  const k = size / FONT.cap;
  const clean = cleanWriting(text);
  const lines = clean ? clean.split('\n').flatMap((l) => wrapLine(l, maxWidth / k)) : [];
  const rand = makeRandom(seed + clean.length * 31);
  const lineHeight = size * (1 + LINE_GAP) + FONT.descent * k * 0.5;
  const top = (FONT.ascent - FONT.cap) * k * 0.5; // room for tall letters and superscripts
  const strokes = [];
  const missing = new Set();
  let width = 0;
  lines.forEach((line, row) => {
    const baseline = top + size + row * lineHeight + rand() * size * 0.06;
    let x = 0;
    for (const run of scriptRuns(line)) {
      const scale = run.script ? SCRIPT_SCALE : 1;
      const shift = run.script > 0 ? -size * 0.48 : run.script < 0 ? size * 0.22 : 0;
      if (run.script && x > 0) x += size * 0.1; // a little air so a raised 2 doesn't touch the 8
      for (const ch of run.text) {
        if (ch !== ' ') {
          if (!FONT.glyphs[ch]) missing.add(ch);
          const g = glyphFor(ch);
          // A small per-letter lift and lean, like a real hand.
          const lift = rand() * size * 0.05;
          const lean = rand() * 0.06;
          for (const s of g.s) {
            const pts = [];
            for (let i = 0; i < s.length; i += 2) {
              const gy = s[i + 1];
              pts.push([
                round1(x + (s[i] + gy * lean) * k * scale),
                round1(baseline + shift + lift - gy * k * scale),
              ]);
            }
            strokes.push(pts);
          }
        }
        x += advance(ch) * k * scale;
      }
    }
    width = Math.max(width, x);
  });
  const height = lines.length ? top + size + (lines.length - 1) * lineHeight + FONT.descent * k * 0.7 : 0;
  return { strokes, width: round1(width), height: round1(height), lines, missing: [...missing], size };
}

function round1(n) { return Math.round(n * 10) / 10; }

/**
 * Places a block of writing on a display (overlay-local DIP), shrinking it to fit and keeping
 * it on screen.
 * @param {{ text:string, x:number, y:number, maxWidth?:number, size?:number, seed?:number }} req
 * @param {{width:number,height:number}} area display size in DIP
 * @returns {{ strokes:number[][][], x:number, y:number, width:number, height:number, size:number, lines:string[], missing:string[] }}
 */
function placeHandwriting({ text, x, y, maxWidth, size = 26, seed, margin = 12 }, area) {
  const roomW = Math.max(80, Math.min(maxWidth || Infinity, area.width - 2 * margin));
  let s = size;
  let block = layoutHandwriting(text, { size: s, maxWidth: roomW, seed });
  // Too tall for the screen: write smaller.
  while (block.height > area.height - 2 * margin && s > MIN_SIZE) {
    s = Math.max(MIN_SIZE, s * 0.85);
    block = layoutHandwriting(text, { size: s, maxWidth: roomW, seed });
  }
  const px = Math.min(Math.max(margin, x), Math.max(margin, area.width - margin - block.width));
  const py = Math.min(Math.max(margin, y), Math.max(margin, area.height - margin - block.height));
  return {
    ...block,
    x: round1(px), y: round1(py),
    strokes: block.strokes.map((st) => st.map(([a, b]) => [round1(a + px), round1(b + py)])),
  };
}

const NARROWER = [1, 0.8, 0.6, 0.45];
const MIN_COLUMN = 220; // DIP: narrower than this, a line of working wraps too much to read
const RESERVE_LINES = 5;  // room looked for when a piece of writing starts (working is usually a few lines)
/** Height of one written line plus the gap to the next, in DIP. */
const lineHeight = (size) => layoutHandwriting('Ag', { size }).height + size * 0.25;

/**
 * Moves the start of a new piece of writing to the nearest free spot with room for a few lines,
 * if where the model asked is covered (the question, the diagram, earlier writing, the screen edge).
 */
function roomForBlock(g, start, size, room) {
  if (!blocked(g, { x: start.x, y: start.y, ...size }, room)) return { ...start, top: start.y };
  // No room that wide: try narrower columns (the text wraps more) before covering anything.
  let spot = null;
  for (const share of NARROWER) {
    const width = Math.max(MIN_COLUMN, size.width * share);
    spot = { ...findSpace(g, { width, height: size.height }, { x: start.x, y: start.y }, room), width };
    if (spot.free || width === MIN_COLUMN) break;
  }
  return { ...start, x: spot.x, y: spot.y, top: spot.y, maxWidth: Math.min(start.maxWidth, spot.width) };
}

const BOARD_SIZE = 26;    // capital height (DIP) of working written on a card
const NOTE_SIZE = 22;     // capital height (DIP) of a note written straight on the screen
const hashText = (s) => [...s].reduce((h, ch) => (h * 31 + ch.codePointAt(0)) % 2147483647, 7);

/**
 * Turns a parsed WRITE/NOTE mark into an overlay item.
 * WRITE with a position starts a new card there; WRITE without one continues on the next
 * line of the last card (or starts one at the top right). NOTE always has a position.
 * @param {{kind:'write'|'note', text:string, x:number|null, y:number|null, w:number, color?:string}} mark
 *   x,y,w normalised to the image the model saw
 * @param {{ display:{width:number,height:number}, region?:{x:number,y:number,width:number,height:number}|null,
 *   card?:{id:string,x:number,y:number,maxWidth:number,top?:number,colWidth?:number}|null,
 *   grid?:object|null, taken?:Array<{x:number,y:number,width:number,height:number}> }} ctx
 *   card = where the last card's next line goes; grid = free/busy screen cells (writing-space.js);
 *   taken = writing already on the screen
 * @returns {{ item:object|null, card:object|null, missing:string[] }}
 */
function writingToOverlay(mark, { display, region = null, card = null, grid = null, taken = [] }) {
  const text = cleanWriting(mark.text);
  if (!text) return { item: null, card, missing: [] };
  const frame = region || { x: 0, y: 0, width: display.width, height: display.height };
  const note = mark.kind === 'note';
  const size = note ? NOTE_SIZE : BOARD_SIZE;
  const positioned = Number.isFinite(mark.x) && Number.isFinite(mark.y);
  const g = grid || emptyGrid(display);
  const margin = note ? 12 : 28;
  const room = { display, taken, margin };
  let start;
  if (positioned) {
    const x = frame.x + mark.x * frame.width;
    const y = frame.y + mark.y * frame.height;
    const maxWidth = mark.w > 0 ? mark.w * frame.width : Math.max(220, Math.min(display.width * 0.45, display.width - x - 24));
    start = { id: `card-${hashText(`${text}${x}${y}`)}`, x, y, maxWidth };
    if (!note) start = roomForBlock(g, start, { width: maxWidth, height: lineHeight(size) * RESERVE_LINES }, room);
    else if (taken.some((t) => overlaps(t, { x, y, width: maxWidth / 2, height: lineHeight(size) }))) {
      const spot = findSpace(g, { width: maxWidth / 2, height: lineHeight(size) }, { x, y }, room);
      start = { ...start, x: spot.x, y: spot.y };
    }
  } else if (card && !note) {
    start = card;
    // The next line under the last one: if it would run off the screen or over content or other
    // writing, carry on in a new column beside this one (before, every such line was clamped onto
    // the same bottom row and they piled up on top of each other).
    const block = layoutHandwriting(text, { size, maxWidth: card.maxWidth });
    if (blocked(g, { x: card.x, y: card.y, width: Math.max(block.width, 1), height: block.height }, room)) {
      const near = { x: card.x + (card.colWidth || card.maxWidth) + GAP, y: card.top ?? card.y };
      start = { ...roomForBlock(g, { ...card, x: near.x, y: near.y }, { width: card.maxWidth, height: Math.max(block.height, lineHeight(size) * 3) }, room), colWidth: 0 };
    }
  } else {
    start = { id: `card-${hashText(text)}`, x: display.width * 0.56, y: display.height * 0.12, maxWidth: display.width * 0.4 };
    if (!note) start = roomForBlock(g, start, { width: start.maxWidth, height: lineHeight(size) * RESERVE_LINES }, room);
  }
  const placed = placeHandwriting({ text, x: start.x, y: start.y, maxWidth: start.maxWidth, size, seed: hashText(text), margin }, display);
  const item = Object.freeze({
    kind: 'write', style: note ? 'note' : 'board', boardId: note ? '' : start.id, color: mark.color || '',
    strokes: placed.strokes, x: placed.x, y: placed.y, width: placed.width, height: placed.height, size: placed.size,
  });
  const next = note ? card : { id: start.id, x: placed.x, y: placed.y + placed.height + placed.size * 0.25, maxWidth: start.maxWidth,
    top: start.top ?? placed.y, colWidth: Math.max(start.colWidth || 0, placed.width) };
  return { item, card: next, missing: placed.missing, lines: placed.lines };
}

const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '−': '⁻', n: 'ⁿ' };
const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉' };
const mapAll = (s, table) => ([...s].every((c) => table[c]) ? [...s].map((c) => table[c]).join('') : null);

/** "AC^2", "x^{n+1}", "a_1" as plain text for the reply card: AC², xⁿ⁺¹, a₁ (else kept as typed). */
function readableMaths(text) {
  return String(text || '')
    .replace(/\^\{([^}]*)\}|\^(-?\d+|n)/g, (m, a, b) => mapAll(a ?? b, SUP) ?? m)
    .replace(/_\{([^}]*)\}|_(\d+)/g, (m, a, b) => mapAll(a ?? b, SUB) ?? m);
}

// Rey writes on the screen only when asked. Any request to write counts ("write it on screen",
// "can you write it for me", "write the code", "jot it down"), and so does solving or answering
// ON the screen ("solve on screen"). Questions ABOUT writing don't: "how do I write a loop",
// "what does this code write", "I need to write an essay".
const WRITE_WORD = /\b(?:write|jot|hand-?writ(?:e|ten|ing))\b/i; // "with handwritten notes" counts too
const ON_SCREEN_WORK = /\b(?:solve|work (?:it |this |that )?out|answer|complete|finish|break (?:it |this |that )?down|show (?:me )?(?:the |your )?(?:working|work|steps|solution|answer))\b[^.?!]{0,40}?\bon (?:the |my |this )?screen\b/i;
// The same said the other way round: "on screen complete a".
const ON_SCREEN_FIRST = /^\s*on (?:the |my |this )?screen\b[,\s]+(?:please\s+)?(?:solve|complete|finish|do|answer|work|show|break|explain)\b/i;
const WRITTEN_ON_SCREEN = /\bwritten\b[^.?!]{0,30}?\b(?:on|across|onto) (?:the |my |this )?screen\b/i;
const ABOUT_WRITING = /\b(?:how (?:do|can|should|would|could) (?:i|you|we|they|one) write|how to write|what (?:does|do|did|will|would)\b[^.?!]{0,40}?\bwrite|(?:when|if|before|after) (?:i|you|we) write|(?:i|we) (?:will|'ll|am going to|want to|need to|have to|must) write)\b/i;

/** Whether the user asked Rey to write on the screen. */
// "Do the working on the screen", "the solution on screen", "complete the maths on screen" — but not
// questions about the user's own working ("is my working on the screen right?").
const WORK_ON_SCREEN = /(?<!\b(?:existing|current|old|previous|other) )\b(?:working|work|steps|solution|answer|maths?) on (?:the |my |this )?screen\b/i;
const ABOUT_MY_WORK = /\bmy (?:working|work|steps|solution|answer)\b|\b(?:right|wrong|correct|mistakes?|check)\b/i;

function asksToWrite(question) {
  const q = String(question || '');
  return ON_SCREEN_WORK.test(q) || ON_SCREEN_FIRST.test(q) || WRITTEN_ON_SCREEN.test(q) || (WRITE_WORD.test(q) && !ABOUT_WRITING.test(q))
    || (WORK_ON_SCREEN.test(q) && !ABOUT_MY_WORK.test(q));
}

const isWriting = (mark) => mark.kind === 'write' || mark.kind === 'note';

/** A structured reply without any handwriting (used when the user didn't ask for writing). */
function withoutWriting(reply) {
  return {
    ...reply,
    annotations: (reply.annotations || []).filter((a) => !isWriting(a)),
    beats: (reply.beats || []).map((b) => ({ ...b, marks: (b.marks || []).filter((m) => !isWriting(m)) })),
  };
}

module.exports = {
  layoutHandwriting, placeHandwriting, writingToOverlay, cleanWriting, scriptRuns, readableMaths,
  asksToWrite, isWriting, withoutWriting, FONT_NAME: FONT.name,
};
