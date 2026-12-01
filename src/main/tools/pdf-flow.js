'use strict';
// The PDF tool turn. Three ways in:
//   "make that a PDF" after a maths answer -> Rey's own layout of the checked solution (no model call)
//   "make a PDF solving ..."              -> the maths solver, then the PDF
//   "make a PDF of notes on ..."          -> the model writes a document, Rey renders it
const path = require('node:path');
const { app, shell } = require('electron');
const { askDocumentProvider } = require('../providers');
const { usageText } = require('../providers/usage');
const { makePdf } = require('./pdf');
const { documentFromSolution } = require('./document-schema');
const { wantsMath, refersToPrevious } = require('../math/math-request');
const { runMathAsk } = require('../math/math-flow');

const RECENT_SOLUTION_MS = 30 * 60 * 1000;
const beat = (say) => ({ say, marks: [], focus: [] });

/** Saves a document as a PDF in Documents\Rey and opens it. */
async function savePdf(ctrl, doc) {
  const generation = ctrl.generation;
  const res = await makePdf(doc, {
    outDir: path.join(app.getPath('documents'), 'Rey'),
    tmpDir: path.join(app.getPath('userData'), 'tmp', 'pdf'),
  });
  ctrl.log(`pdf ok=${res.ok}${res.ok ? ` bytes=${res.bytes} name="${res.name}"` : ` error=${res.error}`}`);
  if (!res.ok) return { ok: false, error: res.error };
  ctrl.lastPdf = res.path;
  // The file is saved either way; after Stop (or a newer question) it just isn't opened.
  if (generation !== ctrl.generation) return { ok: true, name: res.name, stopped: true };
  const failed = await shell.openPath(res.path); // '' on success
  if (failed) ctrl.log(`pdf open failed: ${failed}`);
  return { ok: true, name: res.name };
}

async function finish(ctrl, session, question, spoken, file, extra = {}) {
  const say = file.ok ? `Done. I saved it as ${file.name.replace(/\.pdf$/, '')} in your Documents, in the Rey folder, and opened it.` : file.error;
  const beats = [beat(say)];
  ctrl.ui.card('reply', { question, spoken, reply: { speech: say, details: '', task: '', beats, annotations: [], visual: null, file }, meta: { drivingBlocked: true }, autoTask: false, ...extra });
  await ctrl.playBeats(session, beats, ctrl.store.settings.speak);
  if (ctrl.session !== session) return;
  ctrl.setState(file.ok ? 'idle' : 'error', file.ok ? { notice: `Saved ${file.name}` } : { error: file.error });
}

/**
 * @param {object} ctrl the Controller
 * @param {string} question
 * @param {{spoken:boolean, fallback:Function}} opts
 */
async function runPdfAsk(ctrl, question, { spoken, fallback }) {
  const session = ctrl.session;
  const last = ctrl.lastSolution;
  if (last && Date.now() - last.at < RECENT_SOLUTION_MS && refersToPrevious(question)) {
    ctrl.setState('thinking', { text: 'Making the PDF…' });
    const file = await savePdf(ctrl, documentFromSolution(last.solution, last.report));
    if (ctrl.session !== session || file?.stopped) return; // stopped: the PDF is saved, not announced
    return finish(ctrl, session, question, spoken, file);
  }
  if (wantsMath(question, { hasImage: Boolean(session?.image) })) {
    return runMathAsk(ctrl, question, { spoken, pdf: true, savePdf, toDocument: documentFromSolution, fallback });
  }

  const settings = ctrl.store.settings;
  ctrl.clearOverlay();
  ctrl.abort = new AbortController();
  const signal = ctrl.abort.signal;
  ctrl.setState('thinking', { text: 'Writing the document…' });
  ctrl.ui.card('reply', { question, spoken, pending: true, hasImage: Boolean(session?.image), captureError: session?.captureError });
  const started = Date.now();
  const res = await askDocumentProvider({ provider: settings.provider, question, jpeg: session?.image || null, history: ctrl.historyForModel(), settings, cwd: ctrl.workDir, signal });
  if (signal.aborted || ctrl.session !== session) return;
  ctrl.abort = null;
  ctrl.log(`document provider=${settings.provider} ok=${res.ok} ms=${Date.now() - started}${res.ok ? ` blocks=${res.doc.blocks.length} ${usageText(res.meta)}` : ` error=${String(res.error).slice(0, 200)}`}`);
  if (!res.ok) { ctrl.setState('error', { error: res.error }); ctrl.ui.card('reply', { question, spoken, error: res.error }); return; }
  ctrl.setState('thinking', { text: 'Making the PDF…' });
  const file = await savePdf(ctrl, res.doc);
  if (ctrl.session !== session || file?.stopped) return; // stopped: the PDF is saved, not announced
  ctrl.store.addHistory({ kind: 'ask', question, answer: `Made a PDF: ${res.doc.title}`, provider: settings.provider });
  return finish(ctrl, session, question, spoken, file, { ms: Date.now() - started, hasImage: Boolean(session?.image) });
}

module.exports = { runPdfAsk, savePdf };
