'use strict';
// What the island says while a maths solution streams in. The solution is only spoken or shown
// after Rey's checks (solve.js); this just replaces a frozen "Thinking…" with real progress.

const MAX_LABEL = 20; // keeps the caption within the island line
const LABEL = /"label"\s*:\s*"((?:[^"\\]|\\.){1,200})"/g;

/**
 * @param {{phase:'thinking'|'output', json:string}} progress partial StructuredOutput JSON so far
 * @returns {string}
 */
function mathProgress({ phase, json }) {
  if (phase === 'thinking' || !json) return 'Reading the question…';
  if (/"beats"\s*:/.test(json)) return 'Checking the working…';
  // Diagram items carry labels too ("y = 2x + 1"): only labels before the diagram are parts.
  const diagramAt = json.search(/"diagram"\s*:/);
  if (diagramAt >= 0 && /"show"\s*:\s*true/.test(json.slice(diagramAt))) return 'Drawing the diagram…';
  const parts = diagramAt >= 0 ? json.slice(0, diagramAt) : json;
  const labels = [...parts.matchAll(LABEL)].map((m) => m[1].replace(/\\./g, '').trim()).filter(Boolean);
  const last = labels.at(-1);
  if (!last) return 'Writing the working…';
  return `Working on part ${last.slice(0, MAX_LABEL)}…`;
}

module.exports = { mathProgress };
