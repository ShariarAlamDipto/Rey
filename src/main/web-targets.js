'use strict';
// Websites Rey may open: well-known sites by spoken name, typed/spoken domains and search
// URLs. Only plain http(s) addresses without embedded credentials ever leave this module.

const SITES = Object.freeze({
  youtube: 'https://www.youtube.com', google: 'https://www.google.com', gmail: 'https://mail.google.com',
  'google drive': 'https://drive.google.com', drive: 'https://drive.google.com', 'google docs': 'https://docs.google.com',
  'google sheets': 'https://sheets.google.com', 'google maps': 'https://maps.google.com', maps: 'https://maps.google.com',
  'google calendar': 'https://calendar.google.com', 'google translate': 'https://translate.google.com',
  github: 'https://github.com', chatgpt: 'https://chatgpt.com', claude: 'https://claude.ai',
  wikipedia: 'https://www.wikipedia.org', reddit: 'https://www.reddit.com', twitter: 'https://x.com', x: 'https://x.com',
  facebook: 'https://www.facebook.com', instagram: 'https://www.instagram.com', linkedin: 'https://www.linkedin.com',
  netflix: 'https://www.netflix.com', amazon: 'https://www.amazon.com', outlook: 'https://outlook.live.com',
  'stack overflow': 'https://stackoverflow.com', stackoverflow: 'https://stackoverflow.com',
  'whatsapp web': 'https://web.whatsapp.com', 'spotify web': 'https://open.spotify.com', twitch: 'https://www.twitch.tv',
});

const SEARCH = Object.freeze({
  google: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  youtube: (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
  amazon: (q) => `https://www.amazon.com/s?k=${encodeURIComponent(q)}`,
  wikipedia: (q) => `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(q)}`,
  github: (q) => `https://github.com/search?q=${encodeURIComponent(q)}`,
  maps: (q) => `https://www.google.com/maps/search/${encodeURIComponent(q)}`,
});

const KNOWN_HOSTS = Object.freeze([...new Set(Object.values(SITES).map((u) => new URL(u).hostname.replace(/^www\./, '')))]
  .concat(['google.com', 'youtube.com', 'wikipedia.org', 'en.wikipedia.org', 'amazon.com']));
const MAX_URL = 2048;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?::\d{2,5})?(?:[/?#]\S*)?$/i;

/**
 * Accepts "https://…", "youtube.com", "youtube dot com/feed". Everything else is rejected.
 * @param {string} text
 * @returns {{ok:true, url:string, host:string} | {ok:false, error:string}}
 */
function normalizeUrl(text) {
  if (typeof text !== 'string') return { ok: false, error: 'no address' };
  let t = text.trim().replace(/\s+dot\s+/gi, '.').replace(/\s+slash\s+/gi, '/');
  if (!t || t.length > MAX_URL || /\s/.test(t)) return { ok: false, error: 'not a web address' };
  if (!/^[a-z][a-z0-9+.-]*:/i.test(t)) {
    if (!DOMAIN_RE.test(t)) return { ok: false, error: 'not a web address' };
    t = `https://${t}`;
  }
  let u;
  try { u = new URL(t); } catch { return { ok: false, error: 'not a web address' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: `${u.protocol} links are not allowed` };
  if (u.username || u.password) return { ok: false, error: 'addresses with passwords are not allowed' };
  return { ok: true, url: u.toString(), host: u.hostname.toLowerCase() };
}

/** A well-known site (or a subdomain of one), which is safe to open without asking. */
function isKnownHost(host) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '');
  return KNOWN_HOSTS.some((k) => h === k || h.endsWith(`.${k}`));
}

/** Spoken site name ("youtube", "google drive") -> its address, or null. */
function siteFor(name) {
  const key = String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
  return Object.hasOwn(SITES, key) ? { url: SITES[key], label: titleCase(key) } : null;
}

/** @returns {string|null} search URL for an engine name (default google). */
function searchUrl(engine, query) {
  const q = String(query || '').trim().slice(0, 300);
  const make = SEARCH[String(engine || 'google').toLowerCase()];
  return q && make ? make(q) : null;
}

const titleCase = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/^Youtube$/, 'YouTube').replace(/^Github$/, 'GitHub').replace(/^Chatgpt$/, 'ChatGPT').replace(/^Linkedin$/, 'LinkedIn');

module.exports = { normalizeUrl, isKnownHost, siteFor, searchUrl, SEARCH_ENGINES: Object.keys(SEARCH), titleCase };
