'use strict';
// Worked maths solution in the reply card: mark-scheme working, the answer, and what Rey checked.
// Maths renders through MathTex (whitelisted MathML built as DOM nodes; no HTML strings).
(function () {
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const rich = (tag, cls, input) => window.MathTex.renderInto(make(tag, cls), input || '');

  function checkLine(part) {
    if (!part) return null;
    if (part.linesFailed) return make('p', 'check bad', `${part.linesFailed === 1 ? 'A line' : `${part.linesFailed} lines`} of the working did not check out (marked ✗)`);
    if (part.unverified) return make('p', 'check warn', 'Not verified independently');
    const line = make('p', `check ${part.failed ? 'bad' : 'ok'}`);
    line.textContent = part.failed
      ? `Check failed: ${part.results.filter((r) => !r.ok).map((r) => r.what).join('; ')}`
      : `Checked by Rey: ${part.results.map((r) => r.what).join('; ')}`;
    return line;
  }

  /** Rey's diagram on graph paper, with what Rey computed from it. */
  function drawingBlock(drawing) {
    const fig = make('figure', 'drawing');
    fig.append(window.ReyDrawing.toSvgElement(drawing, document));
    if (drawing.caption) fig.append(make('figcaption', '', drawing.caption));
    if (drawing.facts?.length) {
      const facts = make('ul', 'facts');
      for (const f of drawing.facts) facts.append(make('li', '', f));
      fig.append(facts);
    }
    return fig;
  }

  /** Fills `root` with the solution; returns false when there is none. */
  function renderMath(root, math) {
    root.replaceChildren();
    if (!math?.solution?.readable) return false;
    const { solution, report } = math;
    root.append(make('p', 'board', `Mark scheme: ${solution.board}`));
    if (math.drawing) root.append(drawingBlock(math.drawing));
    solution.parts.forEach((part, i) => {
      const block = make('div', 'part');
      if (part.label) block.append(make('h4', '', `Part ${part.label}`));
      const lines = report?.parts[i]?.lines || [];
      part.steps.forEach((step, j) => {
        // Rey checks each line on its own: a wrong line is crossed, with why on hover.
        const wrong = lines[j]?.status === 'failed';
        const row = make('div', wrong ? 'step wrong' : 'step');
        if (wrong) row.title = `Rey's check: ${lines[j].detail}`;
        row.append(rich('span', 'work', step.working), make('span', 'marks', wrong ? `${step.marks} ✗`.trim() : step.marks));
        if (step.reason) row.append(rich('span', 'why', step.reason));
        block.append(row);
      });
      const answer = make('div', 'answer');
      answer.append(make('b', '', 'Answer'), rich('span', '', part.answer));
      block.append(answer);
      const check = checkLine(report?.parts[i]);
      if (check) block.append(check);
      root.append(block);
    });
    if (solution.tips.length) {
      const tips = make('ul', 'tips');
      for (const t of solution.tips) tips.append(rich('li', '', t));
      root.append(tips);
    }
    return true;
  }

  window.CardMath = { renderMath };
}());
