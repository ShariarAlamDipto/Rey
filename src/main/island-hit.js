'use strict';
// Keeps the island window click-through except over the glass dock itself. The window is a
// tall transparent strip on the top edge; only the dock's rim (tucked away) or the whole dock
// (revealed) should take the mouse. Electron's forwarded mouse moves don't reach the page on
// this Windows setup (see overlay-hit.js), so main watches the cursor and tells the page.

const SLACK = 6; // DIP around the dock that still counts as on it
const MAX_SIDE = 4000;

/**
 * Validates the hit rectangle reported by the island page (window-local DIP).
 * @param {unknown} r
 * @returns {{x:number,y:number,width:number,height:number}|null}
 */
function cleanRect(r) {
  if (!r || typeof r !== 'object') return null;
  const { x, y, width, height } = /** @type {Record<string, unknown>} */ (r);
  const nums = [x, y, width, height];
  if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  if (width <= 0 || height <= 0 || width > MAX_SIDE || height > MAX_SIDE) return null;
  return { x, y, width, height };
}

/**
 * @param {{ cursor:()=>{x:number,y:number}, bounds:()=>({x:number,y:number}|null),
 *   setIgnore:(ignore:boolean)=>void, onHover:(over:boolean)=>void, intervalMs?:number }} deps
 */
function createIslandHitTest({ cursor, bounds, setIgnore, onHover, intervalMs = 50 }) {
  let rect = null;
  let held = false;  // a press or a latched mic is in progress: keep the mouse
  let over = false;
  let ignoring = true;
  let timer = null;

  const applyIgnore = () => {
    const next = !(over || held);
    if (next !== ignoring) { ignoring = next; setIgnore(next); }
  };
  const check = () => {
    const b = bounds();
    const p = cursor();
    const inside = Boolean(b && rect)
      && p.x >= b.x + rect.x - SLACK && p.x <= b.x + rect.x + rect.width + SLACK
      && p.y >= b.y + rect.y - SLACK && p.y <= b.y + rect.y + rect.height + SLACK;
    if (inside !== over) { over = inside; onHover(over); }
    applyIgnore();
  };

  return {
    start() { if (!timer) timer = setInterval(check, intervalMs); },
    stop() { if (timer) clearInterval(timer); timer = null; },
    /** The dock's current hit area, in window-local DIP (null = nothing clickable). */
    setRect(r) { rect = cleanRect(r); check(); },
    /** While the page is mid-press, it keeps the mouse even if the pointer slides off. */
    setHeld(on) { held = on === true; applyIgnore(); },
    isOver: () => over,
    check,
  };
}

module.exports = { createIslandHitTest, cleanRect };
