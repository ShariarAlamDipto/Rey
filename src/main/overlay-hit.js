'use strict';
// Lets the click-through overlay take a click only while the pointer is over one of its close
// buttons (the ✕ beside handwriting). Electron's forwarded mouse moves don't reach the page on
// this Windows setup, so main watches the cursor itself, and only while a ✕ is on screen.

const MAX_TARGETS = 32;
const SLACK = 4; // DIP around a button that still counts as on it

/**
 * Validates targets reported by the overlay page: [{x, y, r}] in overlay-local DIP.
 * @param {unknown} list
 * @returns {{x:number,y:number,r:number}[]}
 */
function cleanTargets(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_TARGETS)
    .filter((t) => t && [t.x, t.y, t.r].every((n) => typeof n === 'number' && Number.isFinite(n)) && t.r > 0 && t.r <= 40)
    .map((t) => ({ x: t.x, y: t.y, r: t.r }));
}

/**
 * @param {{ cursor:()=>{x:number,y:number}, bounds:()=>({x:number,y:number}|null),
 *   setIgnore:(ignore:boolean)=>void, intervalMs?:number }} deps
 */
function createCloseHitTest({ cursor, bounds, setIgnore, intervalMs = 50 }) {
  let targets = [];
  let locked = false; // region selection owns the mouse
  let over = false;
  let timer = null;

  const apply = (next) => {
    if (next === over) return;
    over = next;
    setIgnore(!over);
  };
  const check = () => {
    if (locked) return;
    const b = bounds();
    if (!b || !targets.length) { apply(false); return; }
    const p = cursor();
    apply(targets.some((t) => Math.hypot(p.x - b.x - t.x, p.y - b.y - t.y) <= t.r + SLACK));
  };
  const run = () => {
    if (targets.length && !locked && !timer) timer = setInterval(check, intervalMs);
    if ((!targets.length || locked) && timer) { clearInterval(timer); timer = null; }
  };

  return {
    /** The overlay's current close buttons (empty = nothing to watch). */
    setTargets(list) {
      targets = cleanTargets(list);
      if (!targets.length && !locked) apply(false);
      run();
      check();
    },
    /** While the overlay owns the mouse (region selection), stop deciding for it. */
    setLocked(on) {
      locked = on === true;
      over = false; // whoever unlocks restores click-through
      run();
    },
    isOver: () => over,
    stop() { if (timer) clearInterval(timer); timer = null; },
    check,
  };
}

module.exports = { createCloseHitTest, cleanTargets };
