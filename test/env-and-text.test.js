'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildProviderEnv } = require('../src/main/cli-env');
const { prepareDictationText } = require('../src/main/dictation-text');
const { buildUserPrompt } = require('../src/main/prompt');
const { mergeSettings, DEFAULT_SETTINGS } = require('../src/main/store');
const { splitSentences } = require('../src/main/speech');
const { buildArgs, buildInput } = require('../src/main/providers/claude');

test('provider env removes API keys and nested-session vars, keeps subscription config', () => {
  const source = {
    PATH: 'C:\\x', ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k', CODEX_API_KEY: 'k', CLAUDECODE: '1',
    CLAUDE_CODE_SESSION_ID: 's', CLAUDE_CODE_OAUTH_TOKEN: 't', CLAUDE_CONFIG_DIR: 'd', anthropic_api_key: 'lower',
  };
  const { env, removed } = buildProviderEnv(source);
  assert.deepEqual(Object.keys(env).sort(), ['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR', 'PATH']);
  assert.ok(removed.includes('ANTHROPIC_API_KEY'));
  assert.ok(removed.includes('anthropic_api_key'));
  assert.equal(source.ANTHROPIC_API_KEY, 'k', 'source env must not be mutated');
});

test('dictation text: strips control chars, flattens newlines only in terminals, never adds Enter', () => {
  assert.equal(prepareDictationText('hello\u0007 world\n', 'notepad'), 'hello world');
  assert.equal(prepareDictationText('line one\r\nline two', 'WindowsTerminal'), 'line one line two');
  assert.equal(prepareDictationText('line one\nline two', 'WINWORD'), 'line one\nline two');
  assert.equal(prepareDictationText('rm -rf\n', 'pwsh').endsWith('\n'), false);
});

test('prompt includes the supplied session history, cursor and region flag without trimming old turns', () => {
  const history = Array.from({ length: 10 }, (_, i) => ({ question: `q${i}`, answer: `a${i}` }));
  const p = buildUserPrompt({ question: 'Where is Save?', history, cursor: { x: 0.5, y: 0.25 }, regionSelected: true });
  assert.ok(p.includes('Question: Where is Save?'));
  assert.ok(p.includes('region the user selected'));
  assert.ok(p.includes('x=0.500, y=0.250'));
  assert.ok(p.includes('q0') && p.includes('q3') && p.includes('q9'));
  assert.ok(buildUserPrompt({ question: 'hi', hasImage: false }).includes('No screenshot'));
});

test('settings merge rejects unknown keys and bad values', () => {
  const { settings, rejected } = mergeSettings(DEFAULT_SETTINGS, { provider: 'gpt', rate: 3, speak: 'yes', evil: 1, claudeModel: 'sonnet' });
  assert.equal(settings.provider, DEFAULT_SETTINGS.provider);
  assert.equal(settings.rate, 3);
  assert.equal(settings.claudeModel, 'sonnet');
  assert.equal(settings.speak, true);
  assert.deepEqual(rejected.sort(), ['evil', 'provider', 'speak']);
  assert.equal(mergeSettings(DEFAULT_SETTINGS, { claudeModel: 'x; rm -rf' }).rejected[0], 'claudeModel');
});

test('sentence splitting for incremental speech', () => {
  assert.deepEqual(splitSentences('Hi there. Click Save! Done?'), ['Hi there.', 'Click Save!', 'Done?']);
  assert.deepEqual(splitSentences(''), []);
});

test('claude args confine the CLI: no tools, no MCP, no settings/hooks, no persistence', () => {
  const args = buildArgs({ model: '' });
  const at = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(at('--tools'), '');
  assert.equal(at('--setting-sources'), '');
  for (const f of ['--strict-mcp-config', '--restricted', '--no-session-persistence', '--disable-slash-commands']) assert.ok(args.includes(f), f);
  assert.ok(!args.includes('--bare'), '--bare would skip subscription auth');
  assert.ok(!args.some((a) => /dangerously|bypassPermissions/.test(a)));
  const msg = JSON.parse(buildInput({ text: 'q', image: { base64: 'AAA', mediaType: 'image/jpeg' } }));
  assert.equal(msg.message.content[0].type, 'image');
  assert.equal(msg.message.content[1].text, 'q');
});
