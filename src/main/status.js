'use strict';
// "Is Rey online?" Combines: internet reachability, the selected runtime's sign-in, and
// whether the voice shortcut registered. Feeds the island colour:
//   green = online and ready · amber = online but a real problem needs attention (e.g. the
//   talk shortcut is taken) · red = offline / signed out. Optional upgrades are not issues.
// Checks run at start, every 2 minutes while idle, and on demand. No inference is used.
// The timer's check is one HEAD request; the sign-in (a CLI start) is re-read every 10 minutes,
// on demand, and whenever the last answer was a problem.

const https = require('node:https');
const os = require('node:os');
const { runProcess } = require('./providers/run-process');
const { resolveCodexCommand, codexEnv, isVerifiedCodexVersion } = require('./providers/codex');
const { buildProviderEnv } = require('./cli-env');
const { POLICY, CODEX_BLOCK_REASON } = require('./safety-policy');

const HOSTS = Object.freeze({ claude: 'api.anthropic.com', codex: 'chatgpt.com' });

function reachable(host, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const req = https.request({ host, method: 'HEAD', path: '/', timeout: timeoutMs }, (res) => { res.resume(); resolve(true); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
    req.end();
  });
}

async function runCli(cmd, args, env = buildProviderEnv(process.env).env) {
  try {
    const r = await runProcess(cmd, args, { cwd: os.tmpdir(), env, timeoutMs: 15000 });
    return { ok: r.code === 0, out: `${r.stdout}\n${r.stderr}`.trim(), missing: false };
  } catch (err) {
    return { ok: false, out: '', missing: err.code === 'ENOENT' };
  }
}

/** Checks the runtime's own sign-in without reading any credential files. */
async function checkSignIn(provider, settings) {
  if (provider === 'claude') {
    const r = await runCli(settings.claudePath || 'claude', ['auth', 'status']);
    if (r.missing) return { ok: false, reason: 'Claude Code is not installed' };
    try {
      const s = JSON.parse(r.out.slice(r.out.indexOf('{'), r.out.lastIndexOf('}') + 1));
      if (!s.loggedIn) return { ok: false, reason: 'Claude Code is signed out. Run "claude" in a terminal and log in' };
      if (s.authMethod && s.authMethod !== 'claude.ai') return { ok: false, reason: `Claude Code is using ${s.authMethod}, not your subscription` };
      return { ok: true, detail: `Claude ${s.subscriptionType || ''}`.trim() };
    } catch {
      return { ok: false, reason: 'Could not read Claude Code sign-in status' };
    }
  }
  const exe = await resolveCodexCommand(settings.codexPath);
  if (!exe) return { ok: false, reason: 'Codex is not installed' };
  const version = await runCli(exe, ['--version'], codexEnv());
  if (!version.ok || !version.out.split('\n').some(isVerifiedCodexVersion)) return { ok: false, reason: 'This Codex client version needs verification by Rey before use.' };
  const r = await runCli(exe, ['login', 'status'], codexEnv());
  return r.ok && /logged in using chatgpt/i.test(r.out) ? { ok: true, detail: 'Codex (ChatGPT)' } : { ok: false, reason: 'Codex needs a ChatGPT sign-in. Run "codex login"' };
}

// A good sign-in is trusted for this long. Asking again starts the provider's CLI (a whole Node
// process), which the two-minute timer used to do 30 times an hour while Rey sat idle.
const SIGN_IN_TTL_MS = 10 * 60 * 1000;
// One slow reply is not an outage: the owner's log flipped to "Offline" and back many times a day.
const RETRY_AFTER_MS = 1500;
let signInMemo = null; // { key, at, result } for the last successful check only
let memoGeneration = 0; // a check already running when the memo is forgotten must not write it back

/** Forget the remembered sign-in: the user asked to check now, changed the provider, or a request failed. */
function forgetSignIn() { signInMemo = null; memoGeneration += 1; }

/**
 * @param {{ provider:string, settings:object, hotkeys:{active:object}, engines:{listen:string, speak:string} }} ctx
 * @param {{ probe?:(host:string)=>Promise<boolean>, signIn?:typeof checkSignIn, now?:()=>number, wait?:(ms:number)=>Promise<void> }} deps for tests
 * @returns {Promise<{level:'ready'|'attention'|'offline', summary:string, issues:string[]}>}
 */
async function checkStatus({ provider, settings, hotkeys, engines }, { probe = reachable, signIn: readSignIn = checkSignIn, now = Date.now, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  if (provider === 'codex' && !POLICY.codexInference) return { level: 'attention', summary: 'Local geometry available; Codex confinement pending', issues: [CODEX_BLOCK_REASON] };
  const issues = [];
  const host = HOSTS[provider] || HOSTS.claude;
  const online = await probe(host) || (await wait(RETRY_AFTER_MS), await probe(host));
  if (!online) return { level: 'offline', summary: 'Offline: no internet connection to the AI', issues: ['No internet connection'] };
  const key = JSON.stringify([provider, settings.claudePath || '', settings.codexPath || '']);
  const remembered = signInMemo && signInMemo.key === key && now() - signInMemo.at < SIGN_IN_TTL_MS;
  const generation = memoGeneration;
  const signIn = remembered ? signInMemo.result : await readSignIn(provider, settings);
  // Only a good answer is remembered: a problem is re-checked every time until it clears.
  if (!remembered && generation === memoGeneration) signInMemo = signIn.ok ? { key, at: now(), result: signIn } : null;
  if (!signIn.ok) return { level: 'offline', summary: signIn.reason, issues: [signIn.reason] };
  if (!hotkeys.active.voice) issues.push('Voice shortcut is taken by another app; tap the island instead or pick one in Settings');
  const summary = `Online · ${signIn.detail} · listening: ${engines.listen} · voice: ${engines.speak}`;
  return { level: issues.length ? 'attention' : 'ready', summary, issues };
}

module.exports = { checkStatus, reachable, checkSignIn, forgetSignIn, SIGN_IN_TTL_MS };
