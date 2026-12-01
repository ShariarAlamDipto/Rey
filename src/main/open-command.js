'use strict';
// Direct "open …" commands, done without a model round-trip:
//   "open YouTube", "launch Spotify", "go to github.com", "search YouTube for lofi music",
//   "google weather in Dhaka", "play Coldplay on YouTube".
// Anything vague ("open this", "open the file menu", "open Word and type hello") returns null
// and goes to the normal model path, which can hand it to "do it for me".

const { stripLeadIn } = require('./spoken');
const { normalizeUrl, isKnownHost, siteFor, searchUrl, SEARCH_ENGINES, titleCase } = require('./web-targets');
const { isSensitiveApp } = require('./app-launcher');

const OPEN_VERB = /^(?:open(?:\s+up)?|launch|start(?:\s+up)?|run|fire\s+up|pull\s+up|bring\s+up|go\s+to|navigate\s+to|take\s+me\s+to|visit|switch\s+to)\s+/;
const VAGUE = /\b(this|that|it|these|those|here|there|and|then|after|new tab|tab|menu|folder|window|link|button|setting for|my screen)\b/;
const ENGINES = SEARCH_ENGINES.join('|');
const SEARCH_PATTERNS = [
  new RegExp(`^(?:search|look\\s+up|find)\\s+(${ENGINES})\\s+for\\s+(.+)$`),
  new RegExp(`^(?:search(?:\\s+for)?|look\\s+up|find|play)\\s+(.+?)\\s+(?:on|in)\\s+(${ENGINES})$`),
  // "google X" opens Google. Plain "search (the web) for X" is answered by Rey's own web search.
  /^google\s+(.+)$/,
];
const BROWSER = /^(?:the\s+|my\s+)?(?:web\s+)?(?:browser|internet)$/;

/**
 * @param {string} question
 * @returns {{kind:'search', engine:string, query:string} | {kind:'open', target:string, wantsSite:boolean} | null}
 */
function parseOpenCommand(question) {
  if (typeof question !== 'string' || question.length > 300) return null;
  const q = stripLeadIn(question);
  for (const [i, re] of SEARCH_PATTERNS.entries()) {
    const m = q.match(re);
    if (!m) continue;
    const [engine, query] = i === 0 ? [m[1], m[2]] : i === 1 ? [m[2], m[1]] : ['google', m[1]];
    if (/\b(this|that|these|those|it)\b/.test(query) || query.split(' ').length > 12) return null; // screen-dependent
    return { kind: 'search', engine, query };
  }
  if (!OPEN_VERB.test(q)) return null;
  let target = q.replace(OPEN_VERB, '').replace(/^(?:the|my|a|an)\s+/, '');
  const wantsSite = /\b(website|web\s*site|site|web\s*page|page|in\s+(?:the|my)\s+browser|dot\s+com)\b/.test(target);
  target = target.replace(/\s+(?:website|web\s*site|site|web\s*page|page|app|application|program)$/, '')
    .replace(/\s+in\s+(?:the|my)\s+browser$/, '').trim();
  if (BROWSER.test(target)) return { kind: 'open', target: 'google', wantsSite: true };
  if (!target || target.split(' ').length > 5 || VAGUE.test(target)) return null;
  return { kind: 'open', target, wantsSite };
}

/**
 * Resolves a parsed command against websites and the Start-menu list.
 * An installed app said in full wins ("open WhatsApp"); a known site beats a partial app match.
 * @param {ReturnType<typeof parseOpenCommand>} cmd
 * @param {{ find:(q:string)=>Promise<{app:{name:string,appId:string}, exact:boolean}|null> }} apps
 * @returns {Promise<{kind:'url', url:string, label:string, ask:boolean} | {kind:'app', app:{name:string,appId:string}, label:string, ask:boolean} | null>}
 */
async function resolveOpenCommand(cmd, apps) {
  if (!cmd) return null;
  if (cmd.kind === 'search') {
    const url = searchUrl(cmd.engine, cmd.query);
    return url ? { kind: 'url', url, label: `${titleCase(cmd.engine)} results for ${cmd.query}`, ask: false } : null;
  }
  const t = cmd.target;
  if (/\.|\bdot\b/.test(t)) {
    const u = normalizeUrl(t);
    return u.ok ? { kind: 'url', url: u.url, label: u.host.replace(/^www\./, ''), ask: !isKnownHost(u.host) && /[?#]/.test(u.url) } : null;
  }
  const hit = cmd.wantsSite ? null : await apps.find(t);
  if (hit && hit.exact) return appPlan(hit.app);
  const site = siteFor(t);
  if (site) return { kind: 'url', url: site.url, label: site.label, ask: false };
  return hit ? appPlan(hit.app, hit.exact) : null;
}

const appPlan = (app, exact = true) => ({ kind: 'app', app, label: app.name, ask: !exact || isSensitiveApp(app.name) });

module.exports = { parseOpenCommand, resolveOpenCommand };
