'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const { createCodexAdapter, createCodexResolver, inferenceCatalog, buildArgs, codexEnv, resolveCodexCommand, DISABLED_FEATURES, VERIFIED_CODEX_VERSION, VERIFIED_CODEX_VERSIONS, isVerifiedCodexVersion } = require('../src/main/providers/codex');
const catalog = { models: [{ slug: 'fixture-model', shell_type: 'unified_exec', apply_patch_tool_type: 'freeform', node_repl_disabled: false, multi_agent_version: 'v2', experimental_supported_tools: ['clock'] }] };
const success = (stdout = '') => ({ code: 0, stdout, stderr: '', aborted: false, timedOut: false, overflow: false });

test('Codex compatibility accepts only the explicitly verified builds', () => {
  for (const version of VERIFIED_CODEX_VERSIONS) assert.equal(isVerifiedCodexVersion(`codex-cli ${version}\n`), true);
  for (const output of ['codex-cli 0.165.0', 'codex-cli 0.162.0-alpha.17.20', 'unknown', `codex-cli ${VERIFIED_CODEX_VERSION}\nextra`]) {
    assert.equal(isVerifiedCodexVersion(output), false);
  }
});

test('Codex capability metadata removes command, patch, JS and delegation capabilities', () => {
  const model = inferenceCatalog(JSON.stringify(catalog)).models[0];
  assert.equal(model.shell_type, 'disabled'); assert.equal(model.apply_patch_tool_type, null);
  assert.equal(model.node_repl_disabled, true); assert.equal(model.multi_agent_version, null);
  assert.deepEqual(model.experimental_supported_tools, []);
  assert.equal(catalog.models[0].shell_type, 'unified_exec');
  assert.throws(() => inferenceCatalog('{"models":[]}'));
  assert.throws(() => inferenceCatalog('{"models":[{"slug":"unverified"}]}'));
});

test('Codex launch ignores user config, forces ChatGPT auth and disables execution features', async () => {
  const args = buildArgs({ runDir: 'C:/private fixture', imagePath: 'C:/private fixture/screen.jpg', model: 'fixture-model' });
  for (const flag of ['--ignore-user-config', '--strict-config', '--ephemeral', '--json']) assert.ok(args.includes(flag));
  assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
  for (const feature of DISABLED_FEATURES) assert.ok(args.some((value, i) => value === '--disable' && args[i + 1] === feature));
  assert.ok(args.includes('forced_login_method="chatgpt"'));
  assert.ok(args.includes('approval_policy="never"'));
  assert.ok(args.includes('project_doc_max_bytes=0'));
  assert.ok(args.includes('mcp_servers={}'));
  assert.equal(args.at(-1), '-');
  const env = codexEnv({ OPENAI_API_KEY: 'dummy', CODEX_API_KEY: 'dummy', NODE_OPTIONS: 'dummy', CODEX_HOME: 'C:/signed-in' });
  assert.deepEqual(env, { CODEX_HOME: 'C:/signed-in' });
  assert.equal(await resolveCodexCommand('Z:/missing-codex-fixture.exe'), null);
});

test('Codex discovery skips an unverified PATH build, caches probes, and respects explicit paths', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-codex-discovery-'));
  try {
    const old = path.join(root, 'old.exe'), good = path.join(root, 'good.exe');
    fs.writeFileSync(old, 'old'); fs.writeFileSync(good, 'verified');
    let calls = 0;
    const resolve = createCodexResolver({ candidates: (configured) => configured ? [configured] : [old, good],
      run: async (exe) => { calls++; return success(`codex-cli ${exe === good ? VERIFIED_CODEX_VERSION : '0.161.0'}`); } });
    assert.equal(await resolve(), good);
    assert.equal(await resolve(), good);
    assert.equal(calls, 2, 'unchanged executables do not launch new version probes');
    assert.equal(await resolve(old), old, 'an explicit unverified path remains subject to the adapter gate');
    fs.writeFileSync(good, 'replacement build');
    assert.equal(await resolve(), good);
    assert.equal(calls, 3, 'replacing an executable invalidates its cached version');
    const abort = new AbortController(); abort.abort();
    assert.equal(await resolve(null, { signal: abort.signal }), null);
    assert.equal(calls, 3);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('Codex adapter caches capability probes and cleans request data on success and failure', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-codex-test-'));
  try {
    const exe = path.join(root, 'fixture.exe'); fs.writeFileSync(exe, 'not executable');
    let probes = 0, calls = 0, mode = 'success', auth = 'ChatGPT';
    const ask = createCodexAdapter({ resolve: () => exe, run: async (_exe, args, options) => {
      if (args[0] === '--version') { probes++; return success(`codex-cli ${VERIFIED_CODEX_VERSION}`); }
      if (args.includes('--help')) { probes++; return success('--ignore-user-config --strict-config'); }
      if (args[0] === 'debug') { probes++; return success(JSON.stringify(catalog)); }
      if (args[0] === 'login') return success(`Logged in using ${auth}`);
      calls++;
      const files = fs.readdirSync(options.cwd);
      assert.ok(files.includes('models.json') && files.includes('instructions.md'));
      const model = JSON.parse(fs.readFileSync(path.join(options.cwd, 'models.json'))).models[0];
      assert.equal(model.apply_patch_tool_type, null);
      assert.equal(options.stdin, 'fixture question');
      fs.writeFileSync(path.join(options.cwd, 'last.json'), '{"answer":"fixture"}');
      if (mode === 'error') return { ...success(), code: 1, stderr: 'usage limit reached' };
      if (mode === 'tool') return success('{"type":"item.started","item":{"type":"command_execution"}}\n{"type":"turn.completed"}\n');
      return success('{"type":"item.completed","item":{"type":"agent_message","text":"fixture"}}\n{"type":"turn.completed"}\n');
    } });
    const request = { text: 'fixture question', cwd: root, image: { buffer: Buffer.from('synthetic') }, schema: {}, model: 'fixture-model' };
    assert.equal((await ask(request)).ok, true);
    assert.equal((await ask(request)).ok, true);
    assert.equal(probes, 3); assert.equal(calls, 2);
    assert.deepEqual(fs.readdirSync(root), ['fixture.exe']);
    mode = 'tool'; assert.match((await ask(request)).error, /tool operation/);
    mode = 'error'; assert.match((await ask(request)).error, /usage limit/);
    assert.deepEqual(fs.readdirSync(root), ['fixture.exe']);
    assert.match((await ask({ ...request, model: 'unknown-model' })).error, /verified catalog/);
    assert.equal(calls, 4);
    auth = 'an API key';
    assert.match((await ask(request)).error, /will not use API-key/);
    assert.equal(calls, 4, 'API-key auth must never reach inference');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('Codex refuses unsupported clients and cancelled requests before inference', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rey-codex-old-'));
  try {
    const exe = path.join(root, 'fixture.exe'); fs.writeFileSync(exe, 'fixture');
    let calls = 0;
    const ask = createCodexAdapter({ resolve: () => exe, run: async () => { calls++; return success('old client'); } });
    assert.match((await ask({ text: 'fixture', cwd: root })).error, /not been verified/);
    const abort = new AbortController(); abort.abort();
    assert.equal((await ask({ text: 'fixture', cwd: root, signal: abort.signal })).error, 'cancelled');
    assert.equal(calls, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('Codex can propose a validated task step without executing desktop actions', async () => {
  const file = path.resolve(__dirname, '../src/main/providers/index.js'), req = createRequire(file);
  let seen;
  const context = { module: { exports: {} }, require: (name) => name === './codex' ? { askCodex: async (request) => {
    seen = request;
    return { ok: true, raw: { status: 'need_user', speech: 'Fixture only.', action: { kind: 'none', x: 0, y: 0, x2: 0, y2: 0, text: '', keys: '', scroll: 0, target: '', risky: false } } };
  } } : req(name) };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  const result = await context.module.exports.askNextAction({ provider: 'codex', goal: 'Fixture task', steps: [], stepNumber: 1, maxSteps: 25, jpeg: Buffer.from('synthetic'), settings: {}, cwd: 'fixture' });
  assert.equal(result.ok, true);
  assert.equal(result.step.status, 'need_user');
  assert.equal(seen.image.buffer.toString(), 'synthetic');
  assert.ok(seen.schema.properties.action);
});

test('Codex readiness rejects API-key sign-in and unverified client versions', async () => {
  const file = path.resolve(__dirname, '../src/main/status.js'), req = createRequire(file);
  let version = VERIFIED_CODEX_VERSION, auth = 'ChatGPT';
  const context = { module: { exports: {} }, require: (name) => name === './providers/codex'
    ? { resolveCodexCommand: () => 'fixture.exe', codexEnv: () => ({}), isVerifiedCodexVersion }
    : name === './providers/run-process' ? { runProcess: async (_exe, args) => success(args[0] === '--version' ? `codex-cli ${version}` : `Logged in using ${auth}`) } : req(name) };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  const check = () => context.module.exports.checkSignIn('codex', {});
  for (const supported of VERIFIED_CODEX_VERSIONS) {
    version = supported;
    assert.equal((await check()).ok, true);
  }
  auth = 'an API key'; assert.equal((await check()).ok, false);
  auth = 'ChatGPT'; version = 'unverified-future-client';
  assert.match((await check()).reason, /verification/);
});
