'use strict';
// Official subscription client: isolated configuration, ephemeral structured inference.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { runProcess } = require('./run-process');
const { buildProviderEnv } = require('../cli-env');
const { REPLY_JSON_SCHEMA } = require('../reply-schema');
const { SYSTEM_PROMPT } = require('../prompt');
const { POLICY, CODEX_BLOCK_REASON } = require('../safety-policy');
// Personal-PC compatibility gate: a client update must not silently add native tools.
const VERIFIED_CODEX_VERSION = '0.164.0-alpha.11.1';
const VERIFIED_CODEX_VERSIONS = Object.freeze([VERIFIED_CODEX_VERSION, '0.162.0-alpha.17.2']);
function isVerifiedCodexVersion(output) {
  return VERIFIED_CODEX_VERSIONS.some((version) => output.trim() === `codex-cli ${version}`);
}
const DISABLED_FEATURES = Object.freeze([
  'shell_tool', 'unified_exec', 'shell_snapshot', 'view_image', 'hooks', 'apps',
  'code_mode', 'code_mode_host', 'code_mode_only', 'multi_agent', 'multi_agent_v2',
  'browser_use', 'browser_use_external', 'computer_use', 'in_app_browser',
  'in_app_local_automation', 'image_generation', 'skill_search',
  'skill_mcp_dependency_install', 'workspace_dependencies', 'sleep_tool', 'goals',
]);

function codexCandidates(configured) {
  if (configured) return path.extname(configured).toLowerCase() === '.exe' && fs.existsSync(configured) ? [configured] : [];
  const candidates = [];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const candidate = path.join(dir, 'codex.exe');
    if (dir && fs.existsSync(candidate)) candidates.push(candidate);
  }
  try {
    const root = path.join(os.homedir(), '.vscode', 'extensions');
    candidates.push(...fs.readdirSync(root).filter((d) => d.startsWith('openai.chatgpt-'))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
      .map((d) => path.join(root, d, 'bin', 'windows-x86_64', 'codex.exe'))
      .filter((p) => fs.existsSync(p)));
  } catch { /* PATH clients remain available when the extension directory is absent. */ }
  const seen = new Set();
  return candidates.filter((candidate) => {
    const key = path.resolve(candidate).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}

// PATH and file timestamps can point at an older extension after a reinstall.
// Prefer an actually verified build; an explicit owner path never falls back.
function createCodexResolver({ candidates = codexCandidates, run = runProcess } = {}) {
  const versions = new Map();
  return async function resolve(configured, { signal, cwd = os.tmpdir() } = {}) {
    const found = candidates(configured);
    for (const exe of found) {
      if (signal?.aborted) return null;
      try {
        const stat = fs.statSync(exe), key = `${exe}|${stat.size}|${stat.mtimeMs}`;
        let verified = versions.get(key);
        if (verified === undefined) {
          const result = await run(exe, ['--version'], { cwd, env: codexEnv(), timeoutMs: 5000, signal });
          if (signal?.aborted || result.aborted) return null;
          if (result.code !== 0 || result.timedOut || result.overflow) continue;
          verified = isVerifiedCodexVersion(result.stdout);
          if (versions.size >= 16) versions.clear();
          versions.set(key, verified);
        }
        if (verified) return exe;
      } catch { /* A disappearing/unusable candidate must not hide another installed build. */ }
    }
    // Retain the adapter's explicit unsupported-version error when none match.
    return signal?.aborted ? null : found[0] || null;
  };
}

const resolveCodexCommand = createCodexResolver();

const RUN_DIR = /^codex-[A-Za-z0-9]{6}$/; // what fs.mkdtemp makes from the 'codex-' prefix

/** Deletes a run folder (it holds a screenshot). Windows may still lock files of a just-killed client: retry briefly. */
async function removeRunDir(dir) {
  try { await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); return true; }
  catch { return false; } // still locked: sweepCodexRuns removes it at the next start
}

/** At startup: removes run folders a crash or a file lock left behind in the workspace. */
async function sweepCodexRuns(workDir) {
  let names = [];
  try { names = await fs.promises.readdir(workDir); } catch { return 0; }
  const runs = names.filter((n) => RUN_DIR.test(n));
  const removed = await Promise.all(runs.map((n) => removeRunDir(path.join(workDir, n))));
  return removed.filter(Boolean).length;
}

function codexEnv(source = process.env) {
  const { env } = buildProviderEnv(source);
  if (!Object.keys(env).some((key) => key.toUpperCase() === 'CODEX_HOME')) env.CODEX_HOME = path.join(os.homedir(), '.codex');
  return env;
}

function inferenceCatalog(raw) {
  const catalog = JSON.parse(raw);
  if (!Array.isArray(catalog.models) || !catalog.models.length || catalog.models.length > 200) throw new Error('Codex model catalog unavailable.');
  return { models: catalog.models.map((model) => {
    if (!model || typeof model.slug !== 'string' || !Object.hasOwn(model, 'shell_type') || !Object.hasOwn(model, 'apply_patch_tool_type') || !Object.hasOwn(model, 'node_repl_disabled')) throw new Error('Codex model capability format changed; update Rey before using this client.');
    return { ...model, shell_type: 'disabled', apply_patch_tool_type: null, node_repl_disabled: true,
      tool_mode: 'none', multi_agent_version: null, multi_agent_reasoning_effort: null,
      experimental_supported_tools: [], supports_search_tool: false,
      include_skills_usage_instructions: false, include_plugin_usage_instructions: false, include_apps_usage_instructions: false };
  }) };
}

function buildArgs({ runDir, model = '', imagePath = null }) {
  const args = ['exec', '--ignore-user-config', '--strict-config', '--ephemeral', '--skip-git-repo-check',
    '--sandbox', 'read-only', '--json', '-C', runDir,
    '--output-schema', path.join(runDir, 'schema.json'), '-o', path.join(runDir, 'last.json')];
  const config = {
    forced_login_method: 'chatgpt', model_reasoning_effort: 'low', approval_policy: 'never',
    model_catalog_json: path.join(runDir, 'models.json'), model_instructions_file: path.join(runDir, 'instructions.md'),
    project_doc_max_bytes: 0, web_search: 'disabled',
    'apps._default.enabled': false, mcp_servers: {}, plugins: {}, 'analytics.enabled': false,
  };
  for (const [key, value] of Object.entries(config)) args.push('-c', `${key}=${JSON.stringify(value)}`);
  for (const feature of DISABLED_FEATURES) args.push('--disable', feature);
  if (model) args.push('-m', model);
  if (imagePath) args.push('-i', imagePath);
  args.push('-'); return args;
}

function codexFailure(result) {
  if (result.aborted) return 'cancelled';
  if (result.timedOut) return 'Codex took too long to answer.';
  if (result.overflow) return 'Codex output exceeded its resource limit.';
  const message = `${result.stderr || ''}\n${result.stdout || ''}`;
  if (/usage limit|quota|rate.limit|limit reached/i.test(message)) return 'Codex usage limit reached. Wait for your ChatGPT allowance to reset or select Claude Code.';
  if (/login|auth|signed.out|unauthorized|401/i.test(message)) return 'Codex needs a ChatGPT sign-in. Run codex login in a terminal; API keys are not used.';
  if (/unrecognized|unknown (?:configuration field|field|variant|feature)|unexpected argument/i.test(message)) return 'This Codex client does not support Rey\'s restricted configuration. Update the Codex client and retry.';
  return 'Codex returned no usable answer. Check its sign-in, connection and selected model.';
}

function createCodexAdapter({ run = runProcess, resolve = resolveCodexCommand } = {}) {
  const probes = new Map();
  async function capabilities(exe, env, cwd, signal) {
    const stat = fs.statSync(exe), key = `${exe}|${stat.size}|${stat.mtimeMs}`;
    if (!probes.has(key)) {
      const promise = (async () => {
        const version = await run(exe, ['--version'], { cwd, env, timeoutMs: 15000, signal });
        if (version.code !== 0 || version.aborted || version.timedOut || version.overflow || !isVerifiedCodexVersion(version.stdout)) throw new Error('This Codex client version has not been verified by Rey. Update Rey\'s adapter before using a different client build.');
        const help = await run(exe, ['exec', '--help'], { cwd, env, timeoutMs: 15000, signal });
        if (help.code !== 0 || help.aborted || help.timedOut || !help.stdout.includes('--ignore-user-config') || !help.stdout.includes('--strict-config')) throw new Error('Update Codex: Rey requires a client with isolated configuration support.');
        const bundled = await run(exe, ['debug', 'models', '--bundled'], { cwd, env, timeoutMs: 15000, signal });
        if (bundled.code !== 0 || bundled.aborted || bundled.timedOut || bundled.overflow) throw new Error('Could not verify Codex model capabilities.');
        return inferenceCatalog(bundled.stdout);
      })();
      if (probes.size >= 4) probes.clear();
      probes.set(key, promise);
      promise.catch(() => { if (probes.get(key) === promise) probes.delete(key); });
    }
    return probes.get(key);
  }
  return async function askCodex({ text, image, cwd, command, model = '', systemPrompt = SYSTEM_PROMPT, schema = REPLY_JSON_SCHEMA, signal } = {}) {
    if (!POLICY.codexInference) return { ok: false, error: CODEX_BLOCK_REASON };
    if (signal?.aborted) return { ok: false, error: 'cancelled' };
    if (typeof text !== 'string' || !text.trim() || typeof cwd !== 'string' || !cwd) return { ok: false, error: 'A prompt and private work directory are required.' };
    const exe = await resolve(command, { cwd, signal });
    if (signal?.aborted) return { ok: false, error: 'cancelled' };
    if (!exe) return { ok: false, error: 'Codex CLI not found. Install Codex or its VS Code extension and sign in with ChatGPT.' };
    let runDir;
    try {
      const env = codexEnv();
      const catalog = await capabilities(exe, env, cwd, signal);
      if (signal?.aborted) return { ok: false, error: 'cancelled' };
      if (model && !catalog.models.some((item) => item.slug === model)) return { ok: false, error: `Model ${model} is not in this Codex client's verified catalog. Update Codex or clear the model field.` };
      // Check before applying forced_login_method: the CLI can sign out mismatched auth.
      const auth = await run(exe, ['login', 'status'], { cwd, env, timeoutMs: 15000, signal });
      if (signal?.aborted || auth.aborted) return { ok: false, error: 'cancelled' };
      if (auth.code !== 0 || !/^\s*Logged in using ChatGPT\s*$/im.test(`${auth.stdout}\n${auth.stderr}`)) return { ok: false, error: 'Codex needs a ChatGPT sign-in. Run codex login; Rey will not use API-key authentication.' };
      fs.mkdirSync(cwd, { recursive: true });
      runDir = fs.mkdtempSync(path.join(path.resolve(cwd), 'codex-'));
      fs.writeFileSync(path.join(runDir, 'schema.json'), JSON.stringify(schema));
      fs.writeFileSync(path.join(runDir, 'models.json'), JSON.stringify(catalog));
      fs.writeFileSync(path.join(runDir, 'instructions.md'), systemPrompt);
      const imagePath = image ? path.join(runDir, 'screen.jpg') : null;
      if (imagePath) fs.writeFileSync(imagePath, image.buffer);
      const result = await run(exe, buildArgs({ runDir, model, imagePath }), { cwd: runDir, env, stdin: text, timeoutMs: 180000, signal });
      if (result.aborted || result.timedOut || result.overflow || result.code !== 0) return { ok: false, error: codexFailure(result) };
      const events = result.stdout.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
      if (events.some((event) => event.item && !['agent_message', 'reasoning'].includes(event.item.type))) return { ok: false, error: 'Codex attempted a tool operation; Rey rejected the result.' };
      if (!events.some((event) => event.type === 'turn.completed')) return { ok: false, error: codexFailure(result) };
      const lastPath = path.join(runDir, 'last.json'), stat = fs.lstatSync(lastPath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2 * 1024 * 1024) return { ok: false, error: 'Codex reply file exceeded its resource limit.' };
      return { ok: true, raw: fs.readFileSync(lastPath, 'utf8'), meta: { provider: 'codex', mode: 'restricted-inference' } };
    } catch (error) { return { ok: false, error: signal?.aborted ? 'cancelled' : `Could not use Codex: ${String(error.message).slice(0, 300)}` }; }
    finally { if (runDir && path.dirname(runDir) === path.resolve(cwd)) await removeRunDir(runDir); }
  };
}

const askCodex = createCodexAdapter();
module.exports = { askCodex, resolveCodexCommand, createCodexResolver, codexEnv, inferenceCatalog, buildArgs, createCodexAdapter, sweepCodexRuns, DISABLED_FEATURES, VERIFIED_CODEX_VERSION, VERIFIED_CODEX_VERSIONS, isVerifiedCodexVersion };
