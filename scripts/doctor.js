'use strict';
// Setup check: reports versions and readiness without printing any secret values.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { resolveCodexCommand, codexEnv, VERIFIED_CODEX_VERSIONS, isVerifiedCodexVersion } = require('../src/main/providers/codex');

function run(cmd, args, timeout = 20000, env = process.env) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`.trim() || (r.error ? r.error.message : '');
  return { ok: !r.error && r.status === 0, stdout: r.stdout || '', out: out.split('\n').filter(Boolean).slice(-3).join(' ').trim() };
}

const rows = [];
const add = (name, ok, detail) => rows.push({ name, ok, detail });

(async () => {
add('Windows', process.platform === 'win32', `${process.platform} ${require('node:os').release()}`);
add('Node.js', Number(process.versions.node.split('.')[0]) >= 20, process.versions.node);
const electronPkg = path.join(__dirname, '..', 'node_modules', 'electron', 'package.json');
add('Electron installed', fs.existsSync(electronPkg), fs.existsSync(electronPkg) ? JSON.parse(fs.readFileSync(electronPkg, 'utf8')).version : 'run npm install');
add('three.js installed', fs.existsSync(path.join(__dirname, '..', 'node_modules', 'three', 'build', 'three.module.js')), '');

const claude = run('claude', ['--version']);
add('Claude Code CLI', claude.ok, claude.ok ? claude.out : 'not found. Install Claude Code and run `claude` once to sign in');

const codexPath = await resolveCodexCommand('');
if (codexPath) {
  const v = run(codexPath, ['--version'], 20000, codexEnv());
  const login = run(codexPath, ['login', 'status'], 20000, codexEnv());
  add('Codex CLI', v.ok, `${v.out} (${codexPath})`);
  add('Codex adapter compatibility', v.ok && isVerifiedCodexVersion(v.stdout), `verified builds ${VERIFIED_CODEX_VERSIONS.join(', ')}`);
  add('Codex sign-in', login.ok && /logged in using chatgpt/i.test(login.out), login.ok && /logged in using chatgpt/i.test(login.out) ? 'ChatGPT sign-in ready' : 'Run codex login and sign in with ChatGPT');
} else {
  add('Codex CLI (optional)', false, 'not found; Claude Code alone is enough');
}

const keyVars = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'CODEX_API_KEY'].filter((k) => process.env[k]);
add('No API keys used', true, keyVars.length ? `${keyVars.join(', ')} set in your environment; Rey removes them for its child processes` : 'none set');

const speech = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  'Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; ($s.GetInstalledVoices()|%{$_.VoiceInfo.Name}) -join ", "; $r=New-Object System.Speech.Recognition.SpeechRecognitionEngine; "recognizer " + $r.RecognizerInfo.Culture']);
add('Windows voices + recogniser', speech.ok, speech.out.replace(/\r?\n/g, '; '));
const quick = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "(Get-Process -Name Claude -ErrorAction SilentlyContinue | Select-Object -First 1).Path"]);
if (/WindowsApps\\Claude|Claude\.exe/i.test(quick.out)) {
  add('Note', true, 'Claude desktop is running and owns Ctrl+Alt+Space, which is why Rey talks on Ctrl+Alt+R');
}

const { VoicePacks } = require('../src/main/voice-packs');
const st = new VoicePacks(path.join(process.env.APPDATA || '', 'Rey', 'voice-packs')).status();
add('Free voices (optional)', true, st.whisperCli && st.piperExe
  ? `installed: whisper (${st.whisperModels.map((m) => m.id).join(', ')}), Piper voices (${st.voices.join(', ')})`
  : 'not installed yet. Open Rey → ⋯ → "Set up free voices" (Windows voices are used until then)');

for (const r of rows) console.log(`${r.ok ? ' OK ' : 'WARN'}  ${r.name.padEnd(28)} ${r.detail}`);
const blocking = rows.filter((r) => !r.ok && !/optional/.test(r.name) && r.name !== 'Codex sign-in' && r.name !== 'Codex CLI');
console.log(blocking.length ? `\n${blocking.length} item(s) need attention.` : '\nReady. Run: npm start');
process.exitCode = blocking.length ? 1 : 0;
})().catch((error) => { console.error(`Setup check failed: ${error.message}`); process.exitCode = 1; });
