'use strict';
// A small, safe LaTeX subset -> MathML. Model output is untrusted, so this never passes markup
// through: it parses into a tree of whitelisted MathML elements and text, then either serialises
// it with escaping (main process, PDFs) or builds DOM nodes (renderers). Unknown commands render
// as plain text. Shared as UMD: window.MathTex in renderers, module.exports in Node.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MathTex = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  const MAX_INPUT = 2000;
  const MAX_DEPTH = 24;
  const NS = 'http://www.w3.org/1998/Math/MathML';

  const GREEK = {
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ',
    vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ',
    tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
    Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  };
  const OPERATORS = {
    times: '×', div: '÷', pm: '±', mp: '∓', cdot: '·', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
    approx: '≈', equiv: '≡', sim: '~', to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', implies: '⇒',
    Leftrightarrow: '⇔', iff: '⇔', therefore: '∴', because: '∵', infty: '∞', angle: '∠', triangle: '△',
    parallel: '∥', perp: '⊥', in: '∈', notin: '∉', cup: '∪', cap: '∩', subset: '⊂', subseteq: '⊆', emptyset: '∅',
    varnothing: '∅', sum: '∑', prod: '∏', int: '∫', partial: '∂', nabla: '∇', circ: '∘', degree: '°', prime: '′',
    ldots: '…', cdots: '⋯', dots: '…', lt: '<', gt: '>', mid: '|', setminus: '∖', forall: '∀', exists: '∃',
    '{': '{', '}': '}', '%': '%', '$': '$', '&': '&', '#': '#', '_': '_', '|': '‖',
  };
  const FUNCTIONS = new Set(['sin', 'cos', 'tan', 'sec', 'csc', 'cosec', 'cot', 'arcsin', 'arccos', 'arctan', 'sinh',
    'cosh', 'tanh', 'log', 'ln', 'exp', 'lim', 'max', 'min', 'det', 'gcd', 'mod']);
  const SPACES = { ',': '0.17em', ':': '0.22em', ';': '0.28em', ' ': '0.28em', quad: '1em', qquad: '2em', '!': '0' };
  const ACCENTS = { bar: '¯', overline: '¯', vec: '→', hat: '^', widehat: '^', tilde: '~', dot: '˙', ddot: '¨' };
  const FENCES = { pmatrix: ['(', ')'], bmatrix: ['[', ']'], vmatrix: ['|', '|'], Bmatrix: ['{', '}'], matrix: ['', ''],
    cases: ['{', ''], aligned: ['', ''], align: ['', ''], array: ['', ''] };

  const el = (tag, children = [], attrs = {}) => ({ tag, attrs, children });
  const txt = (tag, text, attrs = {}) => ({ tag, attrs, text: String(text) });
  const row = (children) => (children.length === 1 ? children[0] : el('mrow', children));

  /** Splits LaTeX into tokens: commands, single characters, numbers and whitespace runs. */
  function tokenize(src) {
    const tokens = [];
    for (let i = 0; i < src.length;) {
      const c = src[i];
      if (c === '\\') {
        const m = /^\\([A-Za-z]+|.)/s.exec(src.slice(i));
        if (!m) { i++; continue; }
        tokens.push({ k: 'cmd', v: m[1] });
        i += m[0].length;
      } else if (/\s/.test(c)) {
        while (i < src.length && /\s/.test(src[i])) i++;
        tokens.push({ k: 'ws', v: ' ' }); // read only by \text{...}
      } else if (/[0-9.]/.test(c)) {
        const m = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(src.slice(i)) || ['.'];
        tokens.push({ k: m[0] === '.' ? 'ch' : 'num', v: m[0] });
        i += m[0].length;
      } else {
        tokens.push({ k: 'ch', v: c });
        i++;
      }
    }
    return tokens;
  }

  // A function name (sin, ln, …) is followed by a thin space, also after its powers (sin² x).
  const isFunction = (a) => Boolean(a.attrs?.fn || (/^msu[bp]|^msubsup$/.test(a.tag) && a.children?.[0]?.attrs?.fn));
  function pushAtom(list, a) {
    list.push(a);
    if (isFunction(a)) list.push(el('mspace', [], { width: '0.17em' }));
  }

  function parse(src) {
    const tokens = tokenize(String(src).slice(0, MAX_INPUT));
    let pos = 0;
    const skipWs = () => { while (tokens[pos]?.k === 'ws') pos++; };
    const peek = () => { skipWs(); return tokens[pos]; };
    const next = () => { skipWs(); return tokens[pos++]; };

    // Raw text up to the matching brace (for \text{...}); tokens are rejoined as typed.
    function rawGroup() {
      if (peek()?.v !== '{' || peek()?.k !== 'ch') return '';
      next();
      let depth = 1; let out = '';
      while (pos < tokens.length) {
        const t = tokens[pos++]; // raw: whitespace included
        if (t.k === 'ch' && t.v === '{') depth++;
        if (t.k === 'ch' && t.v === '}' && --depth === 0) break;
        out += t.k === 'cmd' ? (OPERATORS[t.v] || GREEK[t.v] || t.v) : t.v;
      }
      return out.replace(/\s+/g, ' ');
    }

    // One argument: a {group} or a single atom.
    function arg(depth) {
      if (peek()?.k === 'ch' && peek().v === '{') { next(); return row(seq(depth + 1, '}')); }
      const a = atom(depth + 1);
      return a || el('mrow');
    }

    function optionalArg(depth) {
      if (peek()?.k !== 'ch' || peek().v !== '[') return null;
      next();
      return row(seq(depth + 1, ']'));
    }

    function environment(name, depth) {
      const rows = [[[]]];
      while (pos < tokens.length) {
        const t = peek();
        if (t.k === 'cmd' && t.v === 'end') { next(); rawGroup(); break; }
        if (t.k === 'ch' && t.v === '&') { next(); rows[rows.length - 1].push([]); continue; }
        if (t.k === 'cmd' && t.v === '\\') { next(); rows.push([[]]); continue; }
        const cellRow = rows[rows.length - 1];
        const a = atomWithScripts(depth + 1);
        if (a) pushAtom(cellRow[cellRow.length - 1], a);
      }
      const body = rows.filter((r) => r.some((c) => c.length))
        .map((r) => el('mtr', r.map((c) => el('mtd', [row(c)]))));
      const [open, close] = FENCES[name] || ['', ''];
      const align = name === 'cases' || name === 'aligned' || name === 'align' ? { columnalign: 'left' } : {};
      const table = el('mtable', body, align);
      const parts = [];
      if (open) parts.push(txt('mo', open, { stretchy: 'true' }));
      parts.push(table);
      if (close) parts.push(txt('mo', close, { stretchy: 'true' }));
      return row(parts);
    }

    function command(name, depth) {
      if (name === 'frac' || name === 'dfrac' || name === 'tfrac') return el('mfrac', [arg(depth), arg(depth)]);
      if (name === 'binom') {
        const n = arg(depth); const r = arg(depth);
        return el('mrow', [txt('mo', '('), el('mfrac', [n, r], { linethickness: '0' }), txt('mo', ')')]);
      }
      if (name === 'sqrt') {
        const index = optionalArg(depth);
        const body = arg(depth);
        return index ? el('mroot', [body, index]) : el('msqrt', [body]);
      }
      if (name === 'text' || name === 'mathrm' || name === 'textrm' || name === 'textbf' || name === 'mbox' || name === 'operatorname') {
        const t = rawGroup();
        return name === 'operatorname' ? txt('mi', t, { mathvariant: 'normal' }) : txt('mtext', t);
      }
      if (name === 'mathbf' || name === 'boldsymbol') return el('mrow', [arg(depth)], { mathvariant: 'bold' });
      if (ACCENTS[name]) return el('mover', [arg(depth), txt('mo', ACCENTS[name], { stretchy: name === 'vec' || name === 'overline' || name === 'widehat' ? 'true' : 'false' })], { accent: 'true' });
      if (name === 'underline') return el('munder', [arg(depth), txt('mo', '_', { stretchy: 'true' })]);
      if (name === 'left' || name === 'right' || name === 'big' || name === 'Big' || name === 'bigg' || name === 'Bigg') {
        const t = next();
        if (!t || (t.k === 'ch' && t.v === '.')) return null;
        const v = t.k === 'cmd' ? (OPERATORS[t.v] || t.v) : t.v;
        return txt('mo', v, { stretchy: 'true' });
      }
      if (name === 'begin') return environment(rawGroup().trim(), depth);
      if (name === 'end') { rawGroup(); return null; }
      if (Object.prototype.hasOwnProperty.call(SPACES, name)) return el('mspace', [], { width: SPACES[name] });
      if (GREEK[name]) return txt('mi', GREEK[name], /^[A-Z]/.test(name) ? { mathvariant: 'normal' } : {});
      if (OPERATORS[name]) return txt('mo', OPERATORS[name]);
      if (FUNCTIONS.has(name)) return txt('mi', name, { mathvariant: 'normal', fn: true }); // fn: not serialised
      if (name === '\\') return null; // a line break outside an environment: ignore
      return txt('mtext', name); // unknown command: shown as plain text, never interpreted
    }

    function atom(depth) {
      if (depth > MAX_DEPTH) { pos = tokens.length; return null; }
      const t = next();
      if (!t) return null;
      if (t.k === 'num') return txt('mn', t.v);
      if (t.k === 'cmd') return command(t.v, depth);
      if (t.v === '{') return row(seq(depth + 1, '}'));
      if (/[A-Za-z]/.test(t.v)) return txt('mi', t.v);
      if (t.v === "'") return txt('mo', '′');
      if (t.v === '*') return txt('mo', '×');
      if (t.v === '-') return txt('mo', '−');
      return txt('mo', t.v);
    }

    function atomWithScripts(depth) {
      let base = atom(depth);
      if (!base) return null;
      for (;;) {
        const t = peek();
        if (!t || t.k !== 'ch' || (t.v !== '^' && t.v !== '_')) break;
        next();
        const script = arg(depth);
        const other = peek();
        if (other && other.k === 'ch' && (other.v === '^' || other.v === '_') && other.v !== t.v && base.tag !== 'msubsup') {
          next();
          const second = arg(depth);
          const [sub, sup] = t.v === '_' ? [script, second] : [second, script];
          base = el('msubsup', [base, sub, sup]);
        } else {
          base = el(t.v === '^' ? 'msup' : 'msub', [base, script]);
        }
      }
      return base;
    }

    function seq(depth, until) {
      const out = [];
      while (pos < tokens.length) {
        const t = peek();
        if (until && t.k === 'ch' && t.v === until) { next(); break; }
        if (t.k === 'ch' && t.v === '}' && !until) { next(); continue; }
        const a = atomWithScripts(depth);
        if (a) pushAtom(out, a);
      }
      return out;
    }

    return el('math', [row(seq(0, null))]);
  }

  const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ATTRS = new Set(['mathvariant', 'stretchy', 'linethickness', 'width', 'accent', 'columnalign', 'display']);

  function toString(node) {
    const attrs = Object.entries(node.attrs || {}).filter(([k]) => ATTRS.has(k)).map(([k, v]) => ` ${k}="${escape(v)}"`).join('');
    const tag = node.tag === 'math' ? 'math' : node.tag;
    const open = tag === 'math' ? `<math xmlns="${NS}"${attrs}>` : `<${tag}${attrs}>`;
    if (node.text !== undefined) return `${open}${escape(node.text)}</${tag}>`;
    return `${open}${node.children.map(toString).join('')}</${tag}>`;
  }

  function toDom(node, doc) {
    const out = doc.createElementNS(NS, node.tag);
    for (const [k, v] of Object.entries(node.attrs || {})) if (ATTRS.has(k)) out.setAttribute(k, v);
    if (node.text !== undefined) out.textContent = node.text;
    else for (const c of node.children) out.appendChild(toDom(c, doc));
    return out;
  }

  /** Splits prose with $...$ maths into [{text}|{math}] segments. A lone $ stays text. */
  function segments(input) {
    const s = String(input ?? '').slice(0, MAX_INPUT * 4);
    const out = [];
    const re = /\$([^$]+)\$/g;
    let last = 0; let m;
    while ((m = re.exec(s))) {
      if (m.index > last) out.push({ text: s.slice(last, m.index) });
      out.push({ math: m[1] });
      last = re.lastIndex;
    }
    if (last < s.length) out.push({ text: s.slice(last) });
    return out;
  }

  /** Mixed prose + $maths$ as an escaped HTML string. */
  function inlineHtml(input, { display = false } = {}) {
    return segments(input).map((p) => (p.math !== undefined
      ? toString({ ...parse(p.math), attrs: display ? { display: 'block' } : {} })
      : escape(p.text))).join('');
  }

  /** Mixed prose + $maths$ appended to a DOM element as text nodes and MathML. */
  function renderInto(target, input) {
    const doc = target.ownerDocument;
    for (const p of segments(input)) {
      target.appendChild(p.math !== undefined ? toDom(parse(p.math), doc) : doc.createTextNode(p.text));
    }
    return target;
  }

  return { parse, toString, toDom, segments, inlineHtml, renderInto, escape };
}));
