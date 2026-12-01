'use strict';
// Host-side guards for "do it for me" (from the ReAct / UI-TARS reviews):
//  * an action whose outcome is unknown (helper timeout) is never retried automatically
//  * the same action on the same target proposed again and again stops for the user
//  * a target that changed while Allow was pending is looked at again, not clicked blind

const MAX_SAME_ACTION = 3; // the third identical proposal in a row stops the task
const CHANGE_THRESHOLD = 18; // mean per-channel difference (0..255) around the target
const NEAR = 0.02; // normalised distance treated as "the same place"

/** Text result for a helper reply that keeps "it may have happened" distinct from failure. */
function outcomeText(res, failText) {
  if (res && res.ok) return 'ok';
  if (res && res.unknownOutcome) return 'unknown outcome';
  return failText;
}

const sameAction = (a, b) => a.kind === b.kind && (a.target || '') === (b.target || '')
  && (a.text || '') === (b.text || '') && (a.combo || '') === (b.combo || '') && (a.url || '') === (b.url || '') && (a.app || '') === (b.app || '')
  && (a.x === undefined || b.x === undefined || Math.hypot(a.x - b.x, a.y - b.y) <= NEAR);

/** True when `action` would be the MAX_SAME_ACTION-th identical action in a row. */
function isRepeating(steps, action) {
  let run = 0;
  for (let i = steps.length - 1; i >= 0 && sameAction(steps[i].action, action); i--) run += 1;
  return run >= MAX_SAME_ACTION - 1;
}

/**
 * Mean absolute difference of two same-size BGRA bitmaps in a square around (cx, cy).
 * @returns {number} 0..255
 */
function regionDiff(a, b, width, height, cx, cy, radius) {
  const x0 = Math.max(0, Math.round(cx - radius)); const x1 = Math.min(width, Math.round(cx + radius));
  const y0 = Math.max(0, Math.round(cy - radius)); const y1 = Math.min(height, Math.round(cy + radius));
  let sum = 0; let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      n += 3;
    }
  }
  return n ? sum / n : 0;
}

const targetChanged = (diff) => diff > CHANGE_THRESHOLD;

module.exports = { outcomeText, isRepeating, regionDiff, targetChanged, MAX_SAME_ACTION };
