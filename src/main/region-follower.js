'use strict';

// One overlay follows the pointer before a drag, independently of the optional buddy.
function createRegionFollower({ mode, current, underPointer, move, intervalMs = 50 }) {
  let timer = null, active = false, dragging = false;
  const tick = () => {
    if (!active || dragging || mode() !== 'pointer') return;
    const from = current(), to = underPointer();
    if (from && to && from.id !== to.id) move(to);
  };
  const stop = () => { active = false; dragging = false; clearInterval(timer); timer = null; };
  return {
    start() { stop(); active = true; if (mode() === 'pointer') { timer = setInterval(tick, intervalMs); timer.unref?.(); tick(); } },
    stop,
    setDragging(on) { dragging = on === true; },
    tick,
  };
}

module.exports = { createRegionFollower };
