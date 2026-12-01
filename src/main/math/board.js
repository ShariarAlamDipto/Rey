'use strict';
// Writing a checked solution on the screen, line by line: one handwritten line per step of the
// working, revealed while Rey says why that step is done. Lines Rey's own line checks found wrong
// are written in red with a cross. The model writes maths in LaTeX ($...$); the pen font writes
// plain text with x^2 / x_1 scripts, so LaTeX is turned into that here.

const COMMANDS = Object.freeze({
  times: '×', div: '÷', cdot: '·', pm: '±', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
  approx: '≈', to: '→', rightarrow: '→', Rightarrow: '⇒', implies: '⇒', therefore: '∴', infty: '∞',
  angle: '∠', triangle: '△', perp: '⊥', parallel: '∥', int: '∫', sum: 'Σ', Delta: 'Δ', Sigma: 'Σ',
  Omega: 'Ω', Phi: 'Φ', Theta: 'Θ', pi: 'π', theta: 'θ', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ',
  lambda: 'λ', mu: 'μ', sigma: 'σ', phi: 'φ', omega: 'ω', rho: 'ρ', tau: 'τ', epsilon: 'ε', varepsilon: 'ε',
  degree: '°', circ: '°', prime: '′', ldots: '...', cdots: '...', dots: '...', quad: '  ', qquad: '   ',
  '%': '%', '{': '(', '}': ')', ',': ' ', ';': ' ', ':': ' ', '!': '', ' ': ' ', '\\': '; ',
});
const UNWRAP = new Set(['text', 'mathrm', 'textbf', 'mathbf', 'operatorname', 'boldsymbol', 'mathit', 'textrm', 'displaystyle']);
const FRACTIONS = new Set(['frac', 'dfrac', 'tfrac']);
const simple = (s) => /^[\w.′°π√θ^]+$/u.test(s);

/** Reads a {group} at s[i] (or one character); returns [content, next index]. */
function group(s, i) {
  while (s[i] === ' ') i++;
  if (s[i] !== '{') return [s[i] || '', i + 1];
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') depth++;
    else if (s[j] === '}' && --depth === 0) return [s.slice(i + 1, j), j + 1];
  }
  return [s.slice(i + 1), s.length];
}

function convert(s) {
  let out = '';
  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (ch === '\\') {
      const name = /^[A-Za-z]+/.exec(s.slice(i + 1))?.[0] || s[i + 1] || '';
      i += 1 + name.length;
      if (name === 'left' || name === 'right') { if (s[i] === '.') i++; continue; }
      if (FRACTIONS.has(name)) {
        const [a, j] = group(s, i); const [b, k] = group(s, j); i = k;
        const top = convert(a); const bottom = convert(b);
        out += `${simple(top) ? top : `(${top})`}/${simple(bottom) ? bottom : `(${bottom})`}`;
        continue;
      }
      if (name === 'sqrt') {
        let index = '';
        if (s[i] === '[') { const end = s.indexOf(']', i); index = convert(s.slice(i + 1, end)); i = end + 1; }
        const [a, j] = group(s, i); i = j;
        const inner = convert(a);
        out += `${index ? `^{${index}}` : ''}√${simple(inner) ? inner : `(${inner})`}`;
        continue;
      }
      if (UNWRAP.has(name)) { const [a, j] = group(s, i); i = j; out += convert(a); continue; }
      out += Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : name; // \sin, \ln ... are their own names
      continue;
    }
    if ((ch === '^' || ch === '_') && s[i + 1] === '{') {
      const [a, j] = group(s, i + 1); i = j;
      const inner = convert(a);
      out += inner === '°' ? '°' : `${ch}{${inner}}`; // ^{\circ} is a degree sign
      continue;
    }
    if (ch === '{' || ch === '}') { i++; continue; } // grouping only
    out += ch; i++;
  }
  return out;
}

/** "$\frac{x}{2} + 3 = 11$ so" -> "x/2 + 3 = 11 so" (the pen font's syntax). */
function texToHandwriting(text) {
  return convert(String(text || '').replace(/\$/g, '')).replace(/\^°/g, '°').replace(/([\^_])\{([^{}])\}/g, '$1$2').replace(/[ \t]+/g, ' ').trim();
}

/** For speech: "x^2 + 3 = 11" -> "x squared plus 3 equals 11" (reasons are mostly words already). */
function texToSpeech(text) {
  return texToHandwriting(text)
    .replace(/\^2\b/g, ' squared').replace(/\^3\b/g, ' cubed')
    .replace(/\^\{([^}]*)\}|\^(\S)/g, (m, a, b) => ` to the power ${a ?? b}`).replace(/_\{([^}]*)\}|_(\S)/g, ' $1$2')
    .replace(/√/g, ' root ').replace(/×/g, ' times ').replace(/÷/g, ' divided by ').replace(/±/g, ' plus or minus ')
    .replace(/≈/g, ' is about ').replace(/≠/g, ' is not ').replace(/≤/g, ' is at most ').replace(/≥/g, ' is at least ')
    .replace(/(\S)\s*=\s*/g, '$1 equals ').replace(/π/g, ' pi ').replace(/θ/g, ' theta ').replace(/°/g, ' degrees')
    .replace(/\s+/g, ' ').trim();
}

const RED = '#ef4444';
const write = (text, failed = false) => ({ kind: 'write', text: failed ? `${text}  ✗` : text, x: null, y: null, w: 0, ...(failed ? { color: RED } : {}) });

/**
 * Beats that write the solution on the screen, one line per step, each revealed as Rey says why.
 * @param {object} solution sanitised solution (math-schema.js)
 * @param {object} report checkSolution report (with per-line results)
 * @param {string} note Rey's verification sentence ('' when everything checked out)
 * @returns {Array<{say:string, marks:object[], focus:string[]}>}
 */
function boardBeats(solution, report, note = '') {
  const beats = [];
  let pending = [];
  const beat = (say, lines) => {
    if (!say && beats.length) beats[beats.length - 1].marks.push(...pending, ...lines); // nothing to say: show with the last beat
    else beats.push({ say, marks: [...pending, ...lines], focus: [] });
    pending = [];
  };
  solution.parts.forEach((part, p) => {
    const lines = report?.parts[p]?.lines || [];
    if (part.label) pending.push(write(part.label));
    part.steps.forEach((step, i) => {
      const text = `${texToHandwriting(step.working)}${step.marks ? `   ${step.marks}` : ''}`;
      if (!text.trim()) return;
      const line = write(text, lines[i]?.status === 'failed');
      // A line with no reason is written with the next one Rey explains (silent beats never show).
      if (step.reason) beat(texToSpeech(step.reason), [line]); else pending.push(line);
    });
    const answer = texToHandwriting(part.answer);
    if (answer || pending.length) beat(part.sayAnswer || (answer ? `So the answer is ${texToSpeech(part.answer)}.` : ''), answer ? [write(`Answer: ${answer}`)] : []);
  });
  if (pending.length && beats.length) beats[beats.length - 1].marks.push(...pending);
  if (!beats.length) beats.push({ say: 'Here is the working.', marks: pending, focus: [] });
  // The first line starts where the solver saw blank space beside the question; the rest follow under it.
  const first = beats.find((b) => b.marks.length);
  if (first && solution.boardAt) first.marks[0] = { ...first.marks[0], x: solution.boardAt.x, y: solution.boardAt.y };
  if (!beats[0].say) beats[0] = { ...beats[0], say: 'Here is the working, line by line.' };
  if (note) beats.push({ say: note, marks: [], focus: [] });
  return beats;
}

module.exports = { texToHandwriting, texToSpeech, boardBeats };
