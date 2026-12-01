'use strict';
// The maths turn: solve with the selected runtime, check independently, show the mark-scheme
// working in the card, speak the method, and (when asked) save it as a PDF.
const { captureDisplay } = require('../capture');
const { askMathProvider } = require('../providers');
const { usageText } = require('../providers/usage');
const { solutionText } = require('./math-schema');
const { verificationNote } = require('./solve');
const { buildDiagram } = require('../graph/graph-figure');
const { boardBeats } = require('./board');
const { mathProgress } = require('./progress');

const beat = (say) => ({ say, marks: [], focus: [] });

/** Spoken lines: the model's walkthrough, then Rey's honest note about what it verified. */
function mathBeats(solution, note, extra = []) {
  if (!solution.readable) {
    const what = solution.unreadable.length ? `I could not read ${solution.unreadable.join(', ')}.` : 'I could not read the question clearly.';
    return [beat(`${what} Could you select it more closely, or type it for me?`)];
  }
  const lines = solution.beats.length ? solution.beats : solution.parts.map((p) => p.sayAnswer).filter(Boolean);
  return [...(lines.length ? lines : ['Here is the worked solution.']).map(beat), ...extra.map(beat), ...(note ? [beat(note)] : [])];
}

function idleNotice(solution, report) {
  if (!solution.readable) return 'Could not read the question';
  if (report.failed) return 'A check failed: see the working';
  if (report.unverified) return 'Some parts are not verified';
  return `Checked by Rey: ${report.passed} check${report.passed === 1 ? '' : 's'} passed`;
}

/** The solution's diagram, drawn and computed by Rey (null when there is none). */
function diagramOf(ctrl, solution) {
  if (!solution.diagram) return null;
  const d = buildDiagram(solution.diagram);
  if (!d.ok) { ctrl.log(`math diagram error=${d.error}`); return null; }
  return { ...d.drawing, facts: d.facts, errors: d.errors.map((e) => e.error) };
}

/**
 * @param {object} ctrl the Controller (session, store, ui, state and speech helpers)
 * @param {string} question
 * @param {{spoken:boolean, pdf?:boolean, savePdf?:(ctrl:object, doc:object)=>Promise<object>, toDocument?:Function, write?:boolean}} opts
 *   write: the user asked for it on the screen, so the checked working is handwritten there line by line
 */
async function runMathAsk(ctrl, question, { spoken, pdf = false, savePdf = null, toDocument = null, fallback, write = false }) {
  const session = ctrl.session;
  const settings = ctrl.store.settings;
  ctrl.clearOverlay();
  ctrl.abort = new AbortController();
  const signal = ctrl.abort.signal;
  ctrl.setState('thinking', { text: 'Working it out…' });
  ctrl.showReply({ question, spoken, pending: true, hasImage: Boolean(session?.image), captureError: session?.captureError }, write);
  // Exam questions use small print: a whole-screen request is re-captured at full resolution.
  let jpeg = session?.image || null;
  if (jpeg && !session.region && session.display) {
    const sharp = await captureDisplay(session.display, null);
    if (sharp.ok) jpeg = sharp.jpeg;
  }
  if (signal.aborted || ctrl.session !== session) return;
  const started = Date.now();
  // Live progress instead of a frozen "Working it out…" (the solution itself still waits for Rey's checks).
  let caption = '';
  const onProgress = (p) => {
    const next = mathProgress(p);
    if (next === caption || signal.aborted || ctrl.session !== session || ctrl.state !== 'thinking') return;
    caption = next;
    ctrl.setState('thinking', { text: next });
  };
  const res = await askMathProvider({ provider: settings.provider, question, jpeg, history: ctrl.historyForModel(), settings, cwd: ctrl.workDir, signal, onProgress });
  if (signal.aborted || ctrl.session !== session) return;
  ctrl.abort = null;
  ctrl.log(`math provider=${settings.provider} ok=${res.ok} ms=${Date.now() - started}${res.ok
    ? ` board="${res.solution.board}" passed=${res.report.passed} failed=${res.report.failed} unverified=${res.report.unverified} repair=${res.repairUsed} ${usageText(res.meta)}`
    : ` error=${String(res.error).slice(0, 200)}`}`);
  if (!res.ok && res.notMath) return fallback(question, { spoken });
  if (!res.ok) { ctrl.setState('error', { error: res.error }); ctrl.ui.card('reply', { question, spoken, error: res.error }); return; }

  const { solution, report, repairUsed } = res;
  const drawing = diagramOf(ctrl, solution);
  // Rey's own naming of a matrix transformation is worth saying out loud.
  const named = (drawing?.facts || []).filter((f) => f.startsWith('The matrix is'));
  const note = verificationNote(report, repairUsed);
  // On the screen: every line of the working, checked line by line, written as Rey explains it.
  const onBoard = write && solution.readable && Boolean(session?.display);
  const beats = onBoard ? boardBeats(solution, report, [note, ...named].filter(Boolean).join(' ')) : mathBeats(solution, note, named);
  const speech = beats.map((b) => b.say).join(' ');
  const details = solutionText(solution, report);
  if (solution.readable) ctrl.lastSolution = Object.freeze({ solution, report, at: Date.now() });
  ctrl.store.addHistory({ kind: 'ask', question, answer: `${speech}\n${details}`, provider: settings.provider });
  const file = pdf && solution.readable && savePdf ? await savePdf(ctrl, toDocument(solution, report)) : null;
  if (ctrl.session !== session || file?.stopped) return; // stopped: the PDF is saved, not announced
  ctrl.showReply({
    question, spoken,
    reply: { speech, details, task: '', beats, annotations: [], visual: null, math: { solution, report, repairUsed, drawing }, file },
    meta: { ...res.meta, drivingBlocked: true }, ms: Date.now() - started, hasImage: Boolean(jpeg), autoTask: false,
  }, onBoard);
  await ctrl.playBeats(session, beats, settings.speak);
  if (ctrl.session !== session) return;
  ctrl.setState('idle', { notice: file?.ok ? `Saved ${file.name}` : idleNotice(solution, report) });
}

const RECENT_SOLUTION_MS = 5 * 60 * 1000;

/** "Write those steps on the screen" right after a solution: the checked solution is in hand. */
function canWriteLastSolution(ctrl, now = Date.now()) {
  const last = ctrl.lastSolution;
  return Boolean(last && now - last.at < RECENT_SOLUTION_MS && ctrl.session?.display);
}

/** Writes the last checked solution on the screen line by line, without asking the model again. */
async function writeLastSolution(ctrl, question, { spoken }) {
  const session = ctrl.session;
  const { solution, report } = ctrl.lastSolution;
  ctrl.clearOverlay();
  // The old write_at was measured on an earlier capture; the screen may have changed, so find free space now.
  const beats = boardBeats({ ...solution, boardAt: null }, report, verificationNote(report, false));
  ctrl.store.addHistory({ kind: 'ask', question, answer: `Wrote the working on the screen.
${solutionText(solution, report)}`, provider: 'local' });
  ctrl.showReply({ question, spoken, reply: { speech: beats.map((b) => b.say).join(' '), details: solutionText(solution, report), task: '', beats, annotations: [], visual: null, math: { solution, report, repairUsed: false, drawing: null } },
    meta: { drivingBlocked: true }, ms: 0, hasImage: Boolean(session.image), autoTask: false }, true);
  await ctrl.playBeats(session, beats, ctrl.store.settings.speak);
  if (ctrl.session !== session) return;
  ctrl.setState('idle', { notice: idleNotice(solution, report) });
}

module.exports = { runMathAsk, mathBeats, writeLastSolution, canWriteLastSolution };
