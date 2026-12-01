'use strict';
// Global shortcuts with fallbacks. Another app may already own a combo (for example the
// Claude desktop app owns Ctrl+Alt+Space), in which case Windows refuses the registration
// and we try the next candidate. The result is shown on the island so it is never silent.

const CANDIDATES = Object.freeze({
  voice: ['Control+Alt+R', 'Control+Alt+Shift+R', 'Alt+Shift+R'],
  type: ['Control+Alt+T', 'Control+Alt+Shift+T'],
  region: ['Control+Alt+S', 'Control+Alt+Shift+S'],
  dictate: ['Control+Alt+D', 'Control+Alt+Shift+D'],
  stop: ['Control+Alt+Q', 'Control+Alt+Shift+Q'],
  studio: ['Control+Alt+3', 'Control+Alt+Shift+3'],
});

/**
 * Registers one shortcut per action, trying candidates in order.
 * @param {(accel:string, fn:()=>void)=>boolean} register  e.g. globalShortcut.register
 * @param {Record<string, ()=>void>} actions
 * @param {{ voice?: string }} [overrides] user-chosen accelerators tried first
 * @returns {{ active: Record<string,string|null>, conflicts: string[] }}
 */
function registerWithFallbacks(register, actions, overrides = {}) {
  const active = {};
  const conflicts = [];
  const used = new Set();
  for (const [name, fn] of Object.entries(actions)) {
    const list = [overrides[name], ...(CANDIDATES[name] || [])].filter(Boolean);
    active[name] = null;
    for (const accel of list) {
      if (used.has(accel)) continue;
      let ok = false;
      try { ok = register(accel, fn); } catch { ok = false; }
      if (ok) { active[name] = accel; used.add(accel); break; }
      conflicts.push(accel);
    }
  }
  return { active, conflicts };
}

/** "Control+Alt+R" -> "Ctrl+Alt+R" for display. */
function prettyAccel(accel) {
  return accel ? accel.replace(/Control/g, 'Ctrl') : 'not set';
}

module.exports = { CANDIDATES, registerWithFallbacks, prettyAccel };
