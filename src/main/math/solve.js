'use strict';
// Maths question -> mark-scheme solution: one model request, Rey's own checks, and at most ONE
// repair request when the data is invalid or any check fails / is missing.
const { MATH_JSON_SCHEMA, sanitizeSolution } = require('./math-schema');
const { checkSolution, problemsOf } = require('./checks');
const { MATH_SYSTEM_PROMPT, buildMathPrompt } = require('./math-prompt');

const addMeta = (a = {}, b = {}) => ({ ...b, inTokens: (a.inTokens || 0) + (b.inTokens || 0), cachedTokens: (a.cachedTokens || 0) + (b.cachedTokens || 0), outTokens: (a.outTokens || 0) + (b.outTokens || 0) });
const badness = (r) => r.failed * 2 + r.linesFailed * 2 + r.unverified;

/**
 * @param {{ call:(req:object)=>Promise<{ok:boolean, raw?:unknown, meta?:object, error?:string}>, provider:string,
 *   question:string, jpeg:Buffer|null, history?:Array, settings:object, cwd:string, signal?:AbortSignal }} req
 * @returns {Promise<{ok:true, solution:object, report:object, repairUsed:boolean, problems?:string[], meta:object}
 *   | {ok:false, error:string, notMath?:boolean}>}
 */
async function solveMath(req) {
  const send = (repair) => req.call({
    provider: req.provider, jpeg: req.jpeg, settings: req.settings, cwd: req.cwd, signal: req.signal,
    systemPrompt: MATH_SYSTEM_PROMPT, schema: MATH_JSON_SCHEMA, onProgress: req.onProgress || null,
    text: buildMathPrompt({ question: req.question, hasImage: Boolean(req.jpeg), history: req.history || [], repair }),
  });
  const first = await send(null);
  if (!first.ok) return first;
  let meta = first.meta || {};
  const parsed = sanitizeSolution(first.raw);
  if (!parsed.ok && parsed.notMath) return { ok: false, notMath: true, error: 'That is not a maths problem.' };
  // An unreadable question is reported honestly; there is nothing to check.
  if (parsed.ok && !parsed.solution.readable) return { ok: true, solution: parsed.solution, report: checkSolution(parsed.solution), repairUsed: false, meta };
  const report = parsed.ok ? checkSolution(parsed.solution) : null;
  if (parsed.ok && badness(report) === 0) return { ok: true, solution: parsed.solution, report, repairUsed: false, meta };
  if (req.signal?.aborted) return { ok: false, error: 'cancelled' };

  const problems = parsed.ok ? problemsOf(report) : [`The data was invalid: ${parsed.error}`];
  const previous = JSON.stringify(parsed.ok ? parsed.solution : first.raw).slice(0, 8000);
  const second = await send({ previous, problems });
  const keepFirst = () => (parsed.ok ? { ok: true, solution: parsed.solution, report, repairUsed: true, problems, meta } : null);
  if (!second.ok) return keepFirst() || second;
  meta = addMeta(meta, second.meta);
  const repaired = sanitizeSolution(second.raw);
  if (!repaired.ok) return keepFirst() || { ok: false, error: `Rey could not produce a valid solution (${repaired.error}).` };
  const repairedReport = checkSolution(repaired.solution);
  // Keep whichever attempt Rey could verify better; failures stay visible either way.
  if (parsed.ok && badness(repairedReport) > badness(report)) return { ok: true, solution: parsed.solution, report, repairUsed: true, problems, meta };
  return { ok: true, solution: repaired.solution, report: repairedReport, repairUsed: true, problems, meta: { ...meta } };
}

/** What Rey should say about verification, in one honest sentence (or '' when everything checked out). */
function verificationNote(report, repairUsed) {
  if (report.failed) return 'Careful: one of my own checks did not agree with this answer, so please double-check the parts marked in the working.';
  if (report.linesFailed) return `Careful: ${report.linesFailed === 1 ? 'one line' : `${report.linesFailed} lines`} of the working did not check out, so I have marked ${report.linesFailed === 1 ? 'it' : 'them'} with a cross.`;
  if (report.unverified) return 'I could not check every part independently, so treat the unchecked parts with care.';
  return repairUsed ? 'My first attempt failed a check, so I re-worked it, and the corrected answer now checks out.' : '';
}

module.exports = { solveMath, verificationNote };
