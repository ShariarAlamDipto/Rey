'use strict';
// "Do it for me" action contract. The model proposes ONE action per step; everything here
// is validation only. Model output is untrusted: unknown kinds, bad coordinates, disallowed
// keys and oversize text are rejected, and consequential actions are flagged for approval.

const { normalizeUrl, isKnownHost } = require('./web-targets');
const { isSensitiveApp } = require('./app-launcher');

const ACTION_KINDS = Object.freeze(['click', 'double_click', 'right_click', 'type', 'key', 'scroll', 'drag', 'open_url', 'open_app', 'wait', 'none']);
const STATUSES = Object.freeze(['continue', 'done', 'need_user']);
const MAX_TYPE = 500;

const DRIVE_JSON_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['status', 'speech', 'observation', 'completionEvidence', 'action'],
  properties: {
    status: { type: 'string', enum: [...STATUSES], description: 'continue = perform action now; done = goal achieved (action none); need_user = stuck or needs the user.' },
    speech: { type: 'string', description: 'One short sentence narrating what you are doing or the result.' },
    observation: { type: 'string', maxLength: 1200, description: 'Relevant facts visible now: exact paper identities/session, source URLs, download paths, destination and whether prior actions took effect. Do not invent missing facts.' },
    completionEvidence: { type: 'array', maxItems: 2, description: 'Evidence for each rendered OneNote paper printout visible in this screenshot, including paper/date and notebook/section/page. May be supplied on any step; evidence is retained across frames within the run.',
      items: { type: 'object', additionalProperties: false, required: ['paper', 'observation'], properties: {
        paper: { type: 'string', enum: ['P1', 'P2'] }, observation: { type: 'string', maxLength: 800 },
      } } },
    action: {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'x', 'y', 'x2', 'y2', 'text', 'keys', 'scroll', 'target', 'risky'],
      properties: {
        kind: { type: 'string', enum: [...ACTION_KINDS] },
        x: { type: 'number', description: 'Screenshot pixel x of the click/scroll/drag-start point (target center); 0 if unused.' },
        y: { type: 'number', description: 'Screenshot pixel y of the click/scroll/drag-start point (target center); 0 if unused.' },
        x2: { type: 'number', description: 'Screenshot pixel x where a drag ends; 0 if unused.' },
        y2: { type: 'number', description: 'Screenshot pixel y where a drag ends; 0 if unused.' },
        text: { type: 'string', description: 'kind=type: text to type; kind=open_url: the full https URL; kind=open_app: the app name as in the Start menu; empty otherwise.' },
        keys: { type: 'string', description: 'Key combo for kind=key, e.g. "enter", "ctrl+s", "tab"; empty otherwise.' },
        scroll: { type: 'integer', description: 'Wheel notches for kind=scroll; negative scrolls down.' },
        target: { type: 'string', description: 'Name of the control or field acted on, e.g. "Save button".' },
        risky: { type: 'boolean', description: 'true if this sends, submits, posts, deletes, buys, pays, installs or changes security settings.' },
      },
    },
  },
});

const VK = Object.freeze({
  ctrl: 0x11, control: 0x11, shift: 0x10, alt: 0x12,
  enter: 0x0d, return: 0x0d, tab: 0x09, escape: 0x1b, esc: 0x1b, backspace: 0x08, delete: 0x2e, del: 0x2e,
  space: 0x20, up: 0x26, down: 0x28, left: 0x25, right: 0x27, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, 0x70 + i])),
  ...Object.fromEntries(Array.from({ length: 26 }, (_, i) => [String.fromCharCode(97 + i), 0x41 + i])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [String(i), 0x30 + i])),
});
const MODIFIERS = new Set(['ctrl', 'control', 'shift', 'alt']);
// Never allowed: Windows key combos, secure attention, task manager.
const BLOCKED_COMBOS = new Set(['ctrl+alt+delete', 'ctrl+shift+escape', 'ctrl+alt+del']);
const RISKY_COMBOS = new Set(['alt+f4', 'ctrl+w', 'delete', 'del', 'shift+delete', 'ctrl+enter', 'ctrl+d']);
const RISKY_WORDS = /\b(send|submit|post|publish|delete|remove|erase|pay|buy|purchase|order|checkout|install|uninstall|transfer|confirm|sign out|log ?out|format|reset|share)\b/i;

/**
 * Parses "ctrl+shift+s" into virtual-key codes. Modifiers first, one non-modifier key max.
 * @returns {{ok:true, vks:number[], combo:string} | {ok:false, error:string}}
 */
function parseKeys(keys) {
  if (typeof keys !== 'string') return { ok: false, error: 'keys must be a string' };
  const parts = keys.toLowerCase().replace(/\s+/g, '').split('+').filter(Boolean);
  if (!parts.length || parts.length > 4) return { ok: false, error: 'invalid key combo' };
  if (parts.some((p) => p === 'win' || p === 'windows' || p === 'meta' || p === 'super' || p === 'cmd')) {
    return { ok: false, error: 'Windows-key shortcuts are not allowed' };
  }
  const mods = parts.filter((p) => MODIFIERS.has(p));
  const main = parts.filter((p) => !MODIFIERS.has(p));
  if (main.length > 1) return { ok: false, error: 'only one non-modifier key per combo' };
  if (new Set(parts.map((p) => p === 'control' ? 'ctrl' : p)).size !== parts.length || parts.some((p) => !Object.hasOwn(VK, p))) return { ok: false, error: `unknown or duplicate key in "${keys}"` };
  const combo = [...mods.map((m) => (m === 'control' ? 'ctrl' : m)), ...main].join('+');
  if (BLOCKED_COMBOS.has(combo)) return { ok: false, error: `${combo} is not allowed` };
  return { ok: true, vks: [...mods, ...main].map((p) => VK[p]), combo };
}

const clamp01 = (n) => Math.min(1, Math.max(0, n));
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const clean = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, max) : '');

/**
 * Validates one model step.
 * @returns {{ok:true, step:object} | {ok:false, error:string}}
 */
function sanitizeDriveStep(raw) {
  let v = raw;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return { ok: false, error: 'not JSON' }; } }
  if (!v || typeof v !== 'object' || !STATUSES.includes(v.status)) return { ok: false, error: 'bad status' };
  const a = v.action && typeof v.action === 'object' ? v.action : { kind: 'none' };
  if (!ACTION_KINDS.includes(a.kind)) return { ok: false, error: `unknown action ${a.kind}` };
  const step = { status: v.status, speech: clean(v.speech, 300).trim(), action: { kind: a.kind, target: clean(a.target, 120) } };
  step.observation = clean(v.observation, 1200).trim();
  step.completionEvidence = Array.isArray(v.completionEvidence) ? v.completionEvidence.slice(0, 2)
    .filter((e) => e && ['P1', 'P2'].includes(e.paper) && typeof e.observation === 'string')
    .map((e) => ({ paper: e.paper, observation: clean(e.observation, 800).trim() })) : [];
  const act = step.action;
  // "done" together with an open is a common model shorthand for "open it and that's all":
  // perform the open, then finish if it succeeded. Any other action on a non-continue step is dropped.
  if (v.status === 'done' && (act.kind === 'open_url' || act.kind === 'open_app')) { step.status = 'continue'; step.finishAfter = true; }
  else if (v.status !== 'continue') { act.kind = 'none'; }
  if (['click', 'double_click', 'right_click', 'scroll', 'drag'].includes(act.kind)) {
    if (!isNum(a.x) || !isNum(a.y)) return { ok: false, error: 'missing coordinates' };
    if (a.x < 0 || a.x > 1 || a.y < 0 || a.y > 1) return { ok: false, error: 'coordinates outside captured display' };
    act.x = a.x;
    act.y = a.y;
  }
  if (act.kind === 'drag') {
    if (!isNum(a.x2) || !isNum(a.y2)) return { ok: false, error: 'missing drag end' };
    if (a.x2 < 0 || a.x2 > 1 || a.y2 < 0 || a.y2 > 1) return { ok: false, error: 'drag endpoint outside captured display' };
    act.x2 = a.x2;
    act.y2 = a.y2;
  }
  if (act.kind === 'scroll') act.notches = Math.max(-15, Math.min(15, Math.trunc(isNum(a.scroll) && a.scroll !== 0 ? a.scroll : -3)));
  if (act.kind === 'type') {
    act.text = clean(a.text, MAX_TYPE + 1).replace(/\r/g, '');
    if (!act.text) return { ok: false, error: 'empty text' };
    if (act.text.length > MAX_TYPE) return { ok: false, error: 'text too long' };
  }
  if (act.kind === 'open_url') {
    const u = normalizeUrl(a.text);
    if (!u.ok) return { ok: false, error: u.error };
    act.url = u.url;
    act.host = u.host;
  }
  if (act.kind === 'open_app') {
    act.app = clean(a.text, 81).trim();
    if (!act.app || act.app.length > 80) return { ok: false, error: 'bad app name' };
  }
  if (act.kind === 'key') {
    const k = parseKeys(a.keys);
    if (!k.ok) return { ok: false, error: k.error };
    act.vks = k.vks;
    act.combo = k.combo;
  }
  act.risky = isRisky(act, a.risky === true);
  return { ok: true, step };
}

/** Consequential actions always need an explicit tap, whatever the model says. */
function isRisky(act, modelSaysRisky) {
  if (modelSaysRisky) return true;
  // Opening a well-known site or an ordinary app is reversible; unknown sites and system tools are not assumed safe.
  if (act.kind === 'open_url') return !isKnownHost(act.host);
  if (act.kind === 'open_app') return isSensitiveApp(act.app);
  if (act.kind === 'key' && (RISKY_COMBOS.has(act.combo) || act.combo === 'enter' || act.combo.endsWith('+enter'))) return true;
  if (['click', 'double_click', 'right_click', 'drag', 'type', 'key'].includes(act.kind)) return true; // Unknown GUI effects always require step review if driving is certified later.
  if (act.kind === 'type' && /\n/.test(act.text)) return true; // a newline may submit
  return false;
}

/** Accepts short spoken confirmations only. */
function isSpokenYes(transcript) {
  return /^\s*(yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|please do|go for it)[.!]?\s*$/i.test(String(transcript || ''));
}

module.exports = { DRIVE_JSON_SCHEMA, ACTION_KINDS, parseKeys, sanitizeDriveStep, isRisky, isSpokenYes, MAX_TYPE };
