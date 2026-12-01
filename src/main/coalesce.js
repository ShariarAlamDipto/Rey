'use strict';
// One run at a time. A call while a run is in flight joins it and asks for exactly one more
// run afterwards (with whatever is current then), so an older run can never publish last.

/** @param {() => Promise<void>} fn @param {(error: Error) => void} onError */
function coalesce(fn, onError = () => {}) {
  let running = null;
  let again = false;
  return function run() {
    if (running) { again = true; return running; }
    running = (async () => {
      do {
        again = false;
        try { await fn(); } catch (error) { onError(error); }
      } while (again);
    })().finally(() => { running = null; });
    return running;
  };
}

module.exports = { coalesce };
