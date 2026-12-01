'use strict';
const { readUsage } = require('./usage');
const { claudeError } = require('./limits');
// Streaming Claude Code call for fast talk mode: text deltas arrive as they are generated
// (--include-partial-messages), so Rey can start speaking at the first sentence.
// Same confinement as claude.js: no tools, no MCP, no user settings/hooks, no session files,
// subscription sign-in only (an API-key source is refused). The one exception: a question that
// asks to look something up may use Claude Code's WebSearch/WebFetch, and nothing else.

const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { buildProviderEnv } = require('../cli-env');
const { WEB_TOOLS } = require('../web-search');

const TIMEOUT_MS = 90000;
const MAX_STDOUT_BYTES = 8 * 1024 * 1024;
const MAX_LINE_BYTES = 512 * 1024;
const MAX_TEXT_CHARS = 24000;

function buildStreamArgs({ model, systemPrompt, webSearch = false }) {
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    // Web search: exactly these two tools, allowed by name (never a blanket permission bypass).
    ...(webSearch ? ['--tools', ...WEB_TOOLS, '--allowedTools', ...WEB_TOOLS] : ['--tools', '']),
    '--strict-mcp-config',
    '--setting-sources', '',
    '--restricted',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--system-prompt', systemPrompt,
  ];
  if (model) args.push('--model', model);
  return args;
}

/**
 * @param {{ messages: Array<{role:'user'|'assistant', text:string}>, text: string,
 *   image?: {base64:string, mediaType:string, label?:string} | null, cwd: string, command?: string, model?: string,
 *   systemPrompt: string, signal?: AbortSignal, onText?: (delta:string)=>void,
 *   webSearch?: boolean, onTool?: (name:string)=>void }} req  webSearch = allow WebSearch/WebFetch only
 * @returns {Promise<{ok:true, text:string, meta:object} | {ok:false, error:string}>}
 */
function streamClaude({ text, image, cwd, command = 'claude', model = '', systemPrompt, signal, onText = () => {}, webSearch = false, onTool = () => {}, warm = null }) {
  const expectedTools = webSearch ? [...WEB_TOOLS].sort() : [];
  return new Promise((resolve) => {
    if (signal?.aborted) { if (warm) { try { warm.kill(); } catch { /* gone */ } } resolve({ ok: false, error: 'cancelled' }); return; }
    let child;
    try {
      // warm: a process already started with exactly these arguments (claude-warm.js).
      child = warm || spawn(command, buildStreamArgs({ model, systemPrompt, webSearch }), { cwd, env: buildProviderEnv(process.env).env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      resolve({ ok: false, error: `Could not start Claude Code: ${err.message}` });
      return;
    }
    const started = Date.now();
    let full = '';
    let firstTokenMs = null;
    let initModel = '';
    let refused = null;
    let result = null;
    let stderr = '';
    let settled = false;
    let initialized = false;
    let totalBytes = 0;
    let lineBytes = 0;
    let messages = 0;
    const tools = [];
    const finish = (r) => { if (!settled) { settled = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve(r); } };
    const kill = () => { try { child.kill(); } catch { /* gone */ } };
    const onAbort = () => { kill(); finish({ ok: false, error: 'cancelled' }); };
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => { kill(); finish({ ok: false, error: 'Claude Code took too long to answer.' }); }, TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      totalBytes += chunk.length;
      for (const byte of chunk) { if (byte === 10) lineBytes = 0; else lineBytes += 1; if (lineBytes > MAX_LINE_BYTES) break; }
      if (totalBytes > MAX_STDOUT_BYTES || lineBytes > MAX_LINE_BYTES) { kill(); child.stdout.destroy(); finish({ ok: false, error: 'Claude Code output exceeded its resource limit.' }); }
    });
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      if (settled) return;
      let m;
      try { m = JSON.parse(line); } catch { return; }
      if (m.type === 'system' && m.subtype === 'init') {
        initModel = m.model || '';
        // Exactly the tools asked for: none, or the two web tools for a search question.
        const toolsOk = Array.isArray(m.tools) && JSON.stringify([...m.tools].sort()) === JSON.stringify(expectedTools);
        if (m.apiKeySource !== 'none' || !toolsOk) { initialized = false; refused = 'unverified subscription/tool configuration'; kill(); finish({ ok: false, error: 'Claude Code subscription/tool configuration could not be verified.' }); return; }
        initialized = true;
        return;
      }
      // After a web search the answer continues in a new message: keep the words apart.
      if (m.type === 'stream_event' && m.event?.type === 'message_start') {
        messages += 1;
        if (messages > 1 && full && !/\s$/.test(full)) { full += ' '; onText(' '); }
        return;
      }
      if (m.type === 'stream_event' && m.event?.type === 'content_block_start' && /tool_use$/.test(m.event.content_block?.type || '')) {
        const name = String(m.event.content_block.name || 'tool');
        tools.push(name);
        onTool(name);
        return;
      }
      if (m.type === 'stream_event' && m.event?.type === 'content_block_delta' && m.event.delta?.type === 'text_delta') {
        if (!initialized || typeof m.event.delta.text !== 'string' || full.length + m.event.delta.text.length > MAX_TEXT_CHARS) { kill(); finish({ ok: false, error: 'Claude Code returned unverified or oversized text.' }); return; }
        if (firstTokenMs === null) firstTokenMs = Date.now() - started;
        full += m.event.delta.text;
        onText(m.event.delta.text);
        return;
      }
      if (m.type === 'result') result = m;
    });
    child.stderr.on('data', (d) => { if (stderr.length < 4000) stderr += d; });
    child.on('error', (err) => finish({ ok: false, error: err.code === 'ENOENT' ? 'Claude Code CLI not found. Install it and run `claude` once to sign in.' : err.message }));
    child.on('close', () => {
      if (refused) { finish({ ok: false, error: `Refused: Claude Code is using an API key (${refused}) instead of your subscription sign-in.` }); return; }
      if (!initialized || !result) {
        finish({ ok: false, error: `Claude Code returned no result. ${stderr.trim().split('\n').slice(-2).join(' ').slice(0, 300)}`.trim() });
        return;
      }
      if (result.is_error) { finish({ ok: false, error: claudeError(result.result || result.subtype) }); return; }
      finish({ ok: true, text: full || String(result.result || ''), meta: { provider: 'claude', model: initModel, firstTokenMs, durationMs: Date.now() - started, tools, ...readUsage(result) } });
    });

    const content = [];
    if (image) {
      content.push({ type: 'text', text: image.label || 'screenshot of the user\'s screen' });
      content.push({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.base64 } });
    }
    content.push({ type: 'text', text });
    child.stdin.on('error', () => {});
    child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
  });
}

module.exports = { streamClaude, buildStreamArgs };
