'use strict';
// Builds the environment for provider child processes.
// Removes model API-key variables so a CLI can never silently fall back from the
// owner's subscription sign-in to pay-per-use API billing, and removes variables that
// would make a spawned Claude Code think it is nested inside another session.
// The parent process environment is never modified.

const BLOCKED_EXACT = new Set([
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'CODEX_API_KEY',
  'CLAUDECODE',
]);
const BLOCKED_PREFIXES = ['CLAUDE_CODE_', 'CLAUDE_AGENT_SDK', 'CLAUDE_PID', 'CLAUDE_EFFORT'];
// Supported subscription/config variables that must survive the prefix filter.
const ALLOWED_EXACT = new Set(['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_GIT_BASH_PATH', 'CLAUDE_CONFIG_DIR']);
const OS_ENV = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'SYSTEMDRIVE', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'HOMEDRIVE', 'HOMEPATH', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'PROGRAMDATA', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'CODEX_HOME', 'LANG', 'LC_ALL', 'TERM', 'COLORTERM', 'NO_COLOR']);

/**
 * @param {Record<string, string | undefined>} source
 * @returns {{ env: Record<string, string>, removed: string[] }} removed lists names only, never values
 */
function buildProviderEnv(source) {
  const env = {};
  const removed = [];
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined) continue;
    const upper = name.toUpperCase();
    const blocked = !ALLOWED_EXACT.has(upper)
      && (BLOCKED_EXACT.has(upper) || BLOCKED_PREFIXES.some((p) => upper.startsWith(p)));
    if (blocked || (!ALLOWED_EXACT.has(upper) && !OS_ENV.has(upper))) removed.push(name);
    else env[name] = value;
  }
  return { env, removed };
}

module.exports = { buildProviderEnv };
