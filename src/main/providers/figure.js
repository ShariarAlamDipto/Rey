'use strict';
// Diagram -> exact 3D figure: one model request, local validation and measurement checks,
// and at most ONE repair request (shared between "invalid data" and "checks failed").
const { FIGURE_JSON_SCHEMA, sanitizeFigure, summarizeFigure } = require('../figure-schema');
const { checkFigure } = require('../figure-check');
const { FIGURE_SYSTEM_PROMPT, buildFigurePrompt } = require('../figure-prompt');

const addMeta = (a = {}, b = {}) => ({ ...b, inTokens: (a.inTokens || 0) + (b.inTokens || 0), cachedTokens: (a.cachedTokens || 0) + (b.cachedTokens || 0), outTokens: (a.outTokens || 0) + (b.outTokens || 0) });

/**
 * @param {{ call:(req:object)=>Promise<{ok:boolean, raw?:unknown, meta?:object, error?:string}>, provider:string, question:string,
 *   jpeg:Buffer|null, figureSummary?:string, settings:object, cwd:string, signal?:AbortSignal }} req
 * @returns {Promise<{ok:true, figure:object, report:object, repairUsed:boolean, problems?:string[], meta:object} | {ok:false, error:string, notFigure?:boolean}>}
 */
async function askFigure(req) {
  const send = (repair) => req.call({
    provider: req.provider, jpeg: req.jpeg, settings: req.settings, cwd: req.cwd, signal: req.signal,
    systemPrompt: FIGURE_SYSTEM_PROMPT, schema: FIGURE_JSON_SCHEMA,
    text: buildFigurePrompt({ question: req.question, figureSummary: req.figureSummary || '', history: req.history, repair }),
  });
  const first = await send(null);
  if (!first.ok) return first;
  let meta = first.meta || {};
  let parsed = sanitizeFigure(first.raw);
  if (!parsed.ok && parsed.notFigure) return { ok: false, notFigure: true, error: 'That does not look like a geometric figure.' };
  let report = parsed.ok ? checkFigure(parsed.figure) : null;
  if (parsed.ok && !report.failed) return { ok: true, figure: parsed.figure, report, repairUsed: false, meta };
  if (req.signal?.aborted) return { ok: false, error: 'cancelled' };

  const problems = parsed.ok ? report.checks.filter((c) => !c.ok).map((c) => `${c.text}: ${c.detail}`) : [`The data was invalid: ${parsed.error}`];
  const previous = parsed.ok ? summarizeFigure(parsed.figure) : JSON.stringify(first.raw).slice(0, 6000);
  const second = await send({ previous, problems });
  if (!second.ok) return parsed.ok ? { ok: true, figure: parsed.figure, report, repairUsed: true, problems, meta } : second;
  meta = addMeta(meta, second.meta);
  const repaired = sanitizeFigure(second.raw);
  if (!repaired.ok) return parsed.ok ? { ok: true, figure: parsed.figure, report, repairUsed: true, problems, meta } : { ok: false, error: `Rey could not build a valid figure (${repaired.error}).` };
  const repairedReport = checkFigure(repaired.figure);
  // Keep whichever attempt matches the diagram better; failures stay visible either way.
  if (parsed.ok && repairedReport.failed > report.failed) return { ok: true, figure: parsed.figure, report, repairUsed: true, problems, meta };
  return { ok: true, figure: repaired.figure, report: repairedReport, repairUsed: true, problems, meta };
}

module.exports = { askFigure };
