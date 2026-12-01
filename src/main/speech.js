'use strict';
// Local speech for Rey. Nothing here uses the network.
//   Listening: whisper.cpp when its voice pack is installed, else the Windows recogniser.
//   Speaking:  Piper (natural, offline) when installed, else Windows SAPI voices.
// Piper runs as one long-lived process (model loaded once) writing a WAV per line of text;
// the WAV is played by the island window so playback can be stopped instantly.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { WhisperServer } = require('./whisper-server');
const { HelperClient } = require('./helper-client');
const { runProcess } = require('./providers/run-process');

const PIPER_TIMEOUT_MS = 20000;

/** Splits text into sentences so speech can start early and be cancelled between them. */
function splitSentences(text) {
  return (text.match(/[^.!?\n]+[.!?]*\s*/g) || []).map((s) => s.trim()).filter(Boolean);
}

/** Duration of a 16 kHz mono 16-bit WAV buffer. */
function wavSeconds(wav) {
  return Math.max(0, (wav.length - 44) / 32000);
}

// Whisper settings that avoid the failure modes seen in the owner's logs: no shrunken audio
// context (it caused "it's, it's, it's" loops), no carried-over context (-mc 0), non-speech
// tokens suppressed, and a stricter no-speech threshold. Threads = physical cores.
function whisperThreads() { return String(Math.max(2, Math.min(8, Math.floor(require('node:os').cpus().length / 2)))); }

function whisperArgs({ model, file, language }) {
  const threads = whisperThreads();
  return ['-m', model, '-f', file, '-nt', '-np', '-t', threads, '-l', language || 'en', '-mc', '0', '-sns', '-nth', '0.6'];
}

/** Maps the -5..6 speed setting to Piper's length scale (smaller = faster). */
function piperLengthScale(rate) {
  return Math.min(1.4, Math.max(0.6, 1 - (Number(rate) || 0) * 0.06));
}

class PiperProcess {
  constructor({ exe, model, lengthScale, outDir, log, spawnProcess = spawn }) {
    this.outDir = outDir;
    this.log = log;
    this.queue = [];
    this.proc = spawnProcess(exe, ['--model', model, '--output_dir', outDir, '--length_scale', String(lengthScale)], {
      cwd: path.dirname(exe), windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.key = `${exe}|${model}|${lengthScale}`;
    readline.createInterface({ input: this.proc.stdout }).on('line', (line) => {
      const file = line.trim();
      if (this.dead || !file) return;
      const waiter = this.queue.shift();
      if (waiter) waiter.resolve(file);
    });
    this.proc.stderr.on('data', () => {}); // Piper logs progress to stderr
    this.proc.on('exit', (code) => {
      this.dead = true;
      for (const w of this.queue.splice(0)) w.resolve(null);
      if (code) log(`piper exited ${code}`);
    });
    this.proc.on('error', (err) => { this.kill(); log(`piper failed: ${err.message}`); });
    this.proc.stdin.on('error', () => this.kill());
  }

  /** @returns {Promise<Buffer|null>} WAV bytes or null on failure */
  async synth(sentence) {
    if (this.dead) return null;
    const file = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), PIPER_TIMEOUT_MS);
      this.queue.push({ resolve: (f) => { clearTimeout(timer); resolve(f); } });
      try { this.proc.stdin.write(`${sentence.replace(/[\r\n]+/g, ' ')}\n`); }
      catch { this.kill(); }
    });
    if (!file) { this.kill(); return null; }
    try {
      const resolved = path.resolve(this.outDir, file);
      const relative = path.relative(path.resolve(this.outDir), resolved);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || !fs.existsSync(resolved)) return null;
      const stat = fs.lstatSync(resolved);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 * 1024 || path.dirname(fs.realpathSync(resolved)) !== fs.realpathSync(this.outDir)) return null;
      const wav = fs.readFileSync(resolved);
      fs.rmSync(resolved, { force: true });
      return wav;
    } catch { this.kill(); return null; }
  }

  kill() { this.dead = true; for (const w of this.queue.splice(0)) w.resolve(null); try { this.proc.kill(); } catch { /* gone */ } }
}

class Speech {
  /**
   * @param {{ tempDir:string, getSettings:()=>object, packs:import('./voice-packs').VoicePacks,
   *   player:{ play:(wav:Buffer)=>Promise<void>, stop:()=>void }, log:(m:string)=>void }} deps
   */
  constructor({ tempDir, getSettings, packs, player, log }) {
    this.tempDir = tempDir;
    this.getSettings = getSettings;
    this.packs = packs;
    this.player = player;
    this.log = log;
    this.voice = new HelperClient('voice', { timeoutMs: 60000, log });
    this.ears = new HelperClient('ears', { timeoutMs: 60000, log });
    this.speakToken = 0;
    this.piper = null;
    this.piperDir = path.join(tempDir, 'tts');
    fs.mkdirSync(this.piperDir, { recursive: true });
  }

  warmUp() {
    this.voice.start();
    this.ears.start();
    this.ensurePiper();
  }

  /** Which engines are active, for the island status. */
  engines() {
    const st = this.packs.status();
    const s = this.getSettings();
    const usePiper = s.voiceEngine !== 'windows' && st.piperExe && st.voices.length > 0;
    return {
      listen: st.whisperCli && st.whisperModels.length ? 'whisper' : 'windows',
      speak: usePiper ? 'piper' : 'windows',
      packs: st,
    };
  }

  ensurePiper() {
    const st = this.packs.status();
    const s = this.getSettings();
    if (s.voiceEngine === 'windows' || !st.piperExe || !st.voices.length) { this.stopPiper(); return null; }
    const voice = st.voices.includes(s.piperVoice) ? s.piperVoice : st.voices[0];
    const model = this.packs.voicePath(voice);
    const lengthScale = piperLengthScale(s.rate);
    const key = `${st.piperExe}|${model}|${lengthScale}`;
    if (this.piper && !this.piper.dead && this.piper.key === key) return this.piper;
    this.stopPiper();
    this.piper = new PiperProcess({ exe: st.piperExe, model, lengthScale, outDir: this.piperDir, log: this.log });
    return this.piper;
  }

  stopPiper() {
    if (this.piper) this.piper.kill();
    this.piper = null;
  }

  /** Speaks text sentence by sentence; synthesises the next sentence while one plays. */
  speak(text, onSentence = () => {}) {
    return this.speakUnits(splitSentences(text).map((s) => ({ text: s, beat: 0 })), (u) => onSentence(u.text));
  }

  /**
   * Speaks an answer beat by beat. onBeat(i) fires exactly when beat i's audio starts, so
   * marks and visual highlights appear as the matching line is heard.
   */
  speakBeats(beats, onBeat = () => {}, onSentence = () => {}) {
    const units = beats.flatMap((b, i) => splitSentences(b.say).map((s, j) => ({ text: s, beat: i, first: j === 0 })));
    return this.speakUnits(units, (u) => {
      if (u.first) onBeat(u.beat);
      onSentence(u.text);
    });
  }

  async speakUnits(units, onUnit) {
    this.stop();
    if (!units.length) return;
    const token = ++this.speakToken;
    const piper = this.ensurePiper();
    if (!piper) return this.speakWindows(units, token, onUnit);
    let next = piper.synth(units[0]?.text || '');
    for (let i = 0; i < units.length; i++) {
      const wav = await next;
      if (token !== this.speakToken) return;
      if (!wav) { this.log('piper synthesis failed; using Windows voice'); return this.speakWindows(units.slice(i), token, onUnit); }
      if (i + 1 < units.length) next = piper.synth(units[i + 1].text);
      onUnit(units[i]);
      await this.player.play(wav);
    }
  }

  /**
   * Speaks sentences as they stream in. push(text, meta) queues a sentence, end() marks the
   * last; `done` resolves once everything queued has been spoken (or on stop()). The next
   * sentence is synthesised while the current one plays.
   * @returns {{ push:(text:string, meta?:object)=>void, end:()=>void, done:Promise<void> }}
   */
  speakStream(onUnit = () => {}) {
    this.stop();
    const token = ++this.speakToken;
    const queue = [];
    let ended = false;
    let wake = null;
    const poke = () => { if (wake) { const w = wake; wake = null; w(); } };
    const next = () => new Promise((r) => { if (queue.length || ended) r(); else wake = r; });
    const push = (text, meta = {}) => { if (!ended && token === this.speakToken && String(text).trim()) { queue.push({ text: String(text).trim(), ...meta }); poke(); } };
    const end = () => { ended = true; poke(); };
    this.activeStreamEnd = end;
    const done = (async () => {
      const piper = this.ensurePiper();
      let prefetch = null;
      for (;;) {
        await next();
        if (token !== this.speakToken || (!queue.length && ended)) return;
        const unit = queue.shift();
        let wav = null;
        if (piper) {
          wav = prefetch && prefetch.text === unit.text ? await prefetch.p : await piper.synth(unit.text);
          prefetch = queue.length ? { text: queue[0].text, p: piper.synth(queue[0].text) } : null;
        }
        if (token !== this.speakToken) return;
        onUnit(unit);
        if (wav) {
          await this.player.play(wav);
        } else {
          const { windowsVoice, rate } = this.getSettings();
          const res = await this.voice.request('speak', { text: unit.text, voice: windowsVoice, rate });
          if (!res.ok) return;
        }
      }
    })();
    return { push, end, done };
  }

  async speakWindows(units, token, onUnit) {
    const { windowsVoice, rate } = this.getSettings();
    for (const unit of units) {
      if (token !== this.speakToken) return;
      onUnit(unit);
      const res = await this.voice.request('speak', { text: unit.text, voice: windowsVoice, rate });
      if (!res.ok) return;
    }
  }

  stop() {
    this.speakToken += 1;
    if (this.activeStreamEnd) { const end = this.activeStreamEnd; this.activeStreamEnd = null; end(); }
    this.player.stop();
    if (this.piper?.queue.length) this.stopPiper();
    // Killing the helper is the only way to interrupt a SAPI sentence mid-word.
    if (this.voice.pending.size) this.voice.kill();
  }

  async listWindowsVoices() {
    const res = await this.voice.request('voices');
    return res.ok ? res.voices : [];
  }

  /**
   * Transcribes a 16 kHz mono 16-bit WAV buffer.
   * @returns {Promise<{ok:true, text:string, engine:string} | {ok:false, error:string}>}
   */
  /** The warm whisper-server beside whisper-cli, started once per model/language (null = use the CLI). */
  ensureEars() {
    const st = this.packs.status();
    const s = this.getSettings();
    if (s.listenEngine === 'basic' || !st.whisperCli || !st.whisperModels.length) return null;
    const exe = path.join(path.dirname(st.whisperCli), 'whisper-server.exe');
    if (!fs.existsSync(exe)) return null;
    const preferred = st.whisperModels.find((m) => m.id === `whisper-${s.whisperModel}`) || st.whisperModels[0];
    const key = `${exe}|${preferred.file}|${whisperThreads()}|${s.language || 'en'}`;
    if (this.whisperServer && !this.whisperServer.dead && this.whisperServer.key === key) return this.whisperServer.available ? this.whisperServer : null;
    if (this.whisperServer) this.whisperServer.kill();
    this.whisperServer = new WhisperServer({ exe, model: preferred.file, threads: whisperThreads(), language: s.language || 'en', log: this.log });
    return this.whisperServer;
  }

  /** Talk key went down: load the Whisper model while the user is still speaking. */
  prewarmEars() {
    const ears = this.ensureEars();
    if (ears) ears.start().catch(() => { /* transcribe falls back to whisper-cli */ });
  }

  async transcribe(wav) {
    const file = path.join(this.tempDir, `audio-${crypto.randomUUID()}.wav`);
    fs.writeFileSync(file, wav);
    try {
      const st = this.packs.status();
      const s = this.getSettings();
      // 'basic' (older settings files) asks for Windows' offline recogniser, never Whisper.
      if (s.listenEngine !== 'basic' && st.whisperCli && st.whisperModels.length) {
        const preferred = st.whisperModels.find((m) => m.id === `whisper-${s.whisperModel}`) || st.whisperModels[0];
        const started = Date.now();
        const server = this.ensureEars();
        if (server) {
          const warm = await server.transcribe(wav);
          this.log(`whisper ${preferred.id} (server) ${wavSeconds(wav).toFixed(1)}s audio in ${Date.now() - started} ms ok=${warm.ok}${warm.ok ? '' : ` ${warm.error}`}`);
          if (warm.ok) return warm;
        }
        const cliStarted = Date.now();
        const res = await this.transcribeWhisper(st.whisperCli, preferred.file, file, s.language);
        this.log(`whisper ${preferred.id} ${wavSeconds(wav).toFixed(1)}s audio in ${Date.now() - cliStarted} ms ok=${res.ok}`);
        if (res.ok) return res;
        this.log(`whisper failed, falling back: ${res.error}`);
      }
      const res = await this.ears.request('recognize', { path: file });
      if (!res.ok) return { ok: false, error: `Windows speech recognition failed (${res.reason}).` };
      return { ok: true, text: String(res.text || '').trim(), engine: 'windows' };
    } finally {
      fs.rmSync(file, { force: true });
    }
  }

  async transcribeWhisper(cli, model, file, language) {
    const args = whisperArgs({ model, file, language });
    let res;
    // A Whisper that cannot start (missing, or blocked by antivirus) is a failure to fall back from, not a crash.
    try { res = await runProcess(cli, args, { cwd: path.dirname(cli), env: process.env, timeoutMs: 60000 }); }
    catch (error) { return { ok: false, error: `could not start Whisper (${error.code || error.message})` }; }
    if (res.timedOut) return { ok: false, error: 'Whisper took too long' };
    if (res.code !== 0) return { ok: false, error: res.stderr.trim().split('\n').pop()?.slice(0, 200) || `exit ${res.code}` };
    const text = res.stdout.replace(/\[[^\]]*\]|\([^)]*(music|silence|noise)[^)]*\)/gi, ' ').replace(/\s+/g, ' ').trim();
    return { ok: true, text, engine: 'whisper' };
  }

  dispose() {
    this.stopPiper();
    if (this.whisperServer) this.whisperServer.kill();
    this.voice.kill();
    this.ears.kill();
  }
}

module.exports = { Speech, PiperProcess, splitSentences, piperLengthScale, whisperArgs, wavSeconds };
