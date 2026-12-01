'use strict';
const { readUsage } = require('./usage');
const { claudeError } = require('./limits');
// Claude Code adapter. Uses the official `claude` CLI in print mode with the owner's own
// subscription login. Confinement (verified live, see PROGRESS.md):
//   --tools ""              no built-in tools (no shell, file, web or computer tools)
//   --strict-mcp-config     no MCP servers
//   --setting-sources ""    no user/project/local settings, so no user hooks or plugins
//   --restricted            belt and braces: removes command-running tools
//   --no-session-persistence  screenshots are not written to session history
// The init event's apiKeySource must be "none" (subscription), otherwise the reply is refused.

const { runProcess } = require('./run-process');
const { buildProviderEnv } = require('../cli-env');
const { REPLY_JSON_SCHEMA } = require('../reply-schema');
const { SYSTEM_PROMPT } = require('../prompt');

const TIMEOUT_MS = 120000;

const EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);

/** effort: how long the model may reason first (diagrams use 'low': it was ~75% of their time). */
function buildArgs({ model, systemPrompt = SYSTEM_PROMPT, schema = REPLY_JSON_SCHEMA, effort = '', partial = false }) {
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    ...(partial ? ['--include-partial-messages'] : []),
    '--tools', '',
    '--strict-mcp-config',
    '--setting-sources', '',
    '--restricted',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--system-prompt', systemPrompt,
    '--json-schema', JSON.stringify(schema),
  ];
  if (model) args.push('--model', model);
  if (EFFORTS.includes(effort)) args.push('--effort', effort);
  return args;
}

function buildInput({ text, image }) {
  const content = [];
  if (image) {
    content.push({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.base64 } });
  }
  content.push({ type: 'text', text });
  return JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n';
}

/**
 * Progress of a structured reply as it streams (--include-partial-messages): the thinking phase,
 * then the StructuredOutput tool's JSON so far. For captions only; the final result is still
 * taken from the complete output and validated as before.
 */
class StructuredStream {
  constructor(onProgress, { maxChars = 64000 } = {}) { this.onProgress = onProgress; this.maxChars = maxChars; this.json = ''; this.buffer = ''; }
  chunk(text) {
    this.buffer += text;
    let i;
    while ((i = this.buffer.indexOf('\n')) >= 0) { this.line(this.buffer.slice(0, i)); this.buffer = this.buffer.slice(i + 1); }
  }
  line(raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const e = m?.type === 'stream_event' ? m.event : null;
    if (!e) return;
    if (e.type === 'content_block_start' && e.content_block?.type === 'thinking') this.onProgress({ phase: 'thinking', json: '' });
    if (e.type === 'content_block_delta' && e.delta?.type === 'input_json_delta' && typeof e.delta.partial_json === 'string') {
      if (this.json.length + e.delta.partial_json.length > this.maxChars) return;
      this.json += e.delta.partial_json;
      this.onProgress({ phase: 'output', json: this.json });
    }
  }
}

function parseEvents(stdout) {
  const events = [];
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    try { events.push(JSON.parse(line)); } catch { /* ignore non-JSON lines */ }
  }
  return events;
}

/**
 * @param {{ text: string, image?: {base64:string, mediaType:string} | null, cwd: string, command?: string, model?: string,
 *   systemPrompt?: string, schema?: object, signal?: AbortSignal }} req
 * @returns {Promise<{ ok: true, raw: unknown, meta: object } | { ok: false, error: string }>}
 */
async function askClaude({ text, image, cwd, command = 'claude', model = '', systemPrompt, schema, signal, effort = '', onProgress = null }) {
  const { env } = buildProviderEnv(process.env);
  let res;
  try {
    const stream = onProgress ? new StructuredStream(onProgress) : null;
    res = await runProcess(command, buildArgs({ model, systemPrompt, schema, effort, partial: Boolean(stream) }), { cwd, env, stdin: buildInput({ text, image }), timeoutMs: TIMEOUT_MS, signal, onStdout: stream ? (c) => stream.chunk(c) : null });
  } catch (err) {
    return { ok: false, error: err.code === 'ENOENT' ? 'Claude Code CLI not found. Install it and run `claude` once to sign in.' : `Could not start Claude Code: ${err.message}` };
  }
  if (res.aborted) return { ok: false, error: 'cancelled' };
  if (res.timedOut) return { ok: false, error: 'Claude Code took too long to answer.' };
  if (res.overflow) return { ok: false, error: 'Claude Code output exceeded its resource limit.' };

  const events = parseEvents(res.stdout);
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
  if (!init || init.apiKeySource !== 'none' || !Array.isArray(init.tools) || init.tools.some((t) => t !== 'StructuredOutput')) return { ok: false, error: 'Claude Code subscription/tool configuration could not be verified.' };
  if (init && init.apiKeySource && init.apiKeySource !== 'none') {
    return { ok: false, error: `Refused: Claude Code is using an API key (${init.apiKeySource}) instead of your subscription sign-in.` };
  }
  const result = events.findLast((e) => e.type === 'result');
  if (!result) {
    const hint = res.stderr.trim().split('\n').slice(-2).join(' ').slice(0, 300);
    return { ok: false, error: `Claude Code returned no result.${hint ? ` ${hint}` : ''} If you are signed out, run \`claude\` in a terminal and log in.` };
  }
  if (result.is_error) return { ok: false, error: claudeError(result.result || result.subtype) };
  const raw = result.structured_output ?? result.result;
  return { ok: true, raw, meta: { provider: 'claude', model: init?.model, durationMs: result.duration_ms, ...readUsage(result) } };
}

module.exports = { askClaude, buildArgs, buildInput, parseEvents, StructuredStream };
