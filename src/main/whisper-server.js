'use strict';
// Warm Whisper. whisper-cli loads the model from disk for every utterance; whisper-server (in the
// same whisper.cpp pack) keeps it loaded, which measured 1.1 s vs 1.6-1.8 s for the same clip on
// the owner's laptop. One process, loopback only, on a free port; Speech falls back to the CLI on
// any failure, so a blocked or crashed server never costs the user their words.

const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

const READY_TIMEOUT_MS = 15000;
// After a failed start (blocked, hung, slow disk) the CLI is used for a while instead of making
// every utterance wait for another start attempt.
const FAILURE_COOLDOWN_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 60000;
const HOST = '127.0.0.1';

/** Same decoding options as whisper-cli in speech.js (no prompt carry-over, non-speech suppressed). */
function serverArgs({ model, threads, language, port }) {
  return ['-m', model, '-t', String(threads), '-l', language || 'en', '-mc', '0', '-sns', '-nth', '0.6', '-nt',
    '--host', HOST, '--port', String(port)];
}

/** Whisper output without bracketed tags ([BLANK_AUDIO]) or (music)/(noise) markers. */
function cleanWhisperText(raw) {
  return String(raw || '').replace(/\[[^\]]*\]|\([^)]*(music|silence|noise)[^)]*\)/gi, ' ').replace(/\s+/g, ' ').trim();
}

/** A free loopback port (the OS picks it; closed again before the server binds it). */
function pickFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, HOST, () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class WhisperServer {
  /**
   * @param {{ exe:string, model:string, threads:string, language:string, log:(m:string)=>void,
   *   spawnProcess?:typeof spawn, fetchImpl?:typeof fetch, pickPort?:()=>Promise<number>, readyPollMs?:number,
   *   readyTimeoutMs?:number, now?:()=>number }} deps
   */
  constructor({ exe, model, threads, language, log, spawnProcess = spawn, fetchImpl = globalThis.fetch, pickPort = pickFreePort, readyPollMs = 100, readyTimeoutMs = READY_TIMEOUT_MS, now = Date.now }) {
    Object.assign(this, { exe, model, threads, language, log, spawnProcess, fetchImpl, pickPort, readyPollMs, readyTimeoutMs, now });
    this.failedUntil = 0;
    this.key = `${exe}|${model}|${threads}|${language}`;
    this.proc = null;
    this.ready = null; // Promise<string base URL> while starting or running
    this.dead = false;
  }

  /** False while cooling down after a failed start (callers use whisper-cli meanwhile). */
  get available() { return !this.dead && this.now() >= this.failedUntil; }

  /** Starts the server (once) and resolves with its base URL when it answers. */
  start() {
    if (this.dead) return Promise.reject(new Error('Whisper server stopped'));
    if (!this.available) return Promise.reject(new Error('Whisper server is cooling down after a failed start'));
    if (!this.ready) {
      this.ready = this.launch();
      this.ready.catch((error) => {
        this.stopProcess(); this.ready = null;
        this.failedUntil = this.now() + FAILURE_COOLDOWN_MS;
        this.log(`whisper server unavailable for ${FAILURE_COOLDOWN_MS / 60000} min: ${String(error.message).slice(0, 120)}`);
      });
    }
    return this.ready;
  }

  async launch() {
    const port = await this.pickPort();
    const proc = this.spawnProcess(this.exe, serverArgs({ model: this.model, threads: this.threads, language: this.language, port }),
      { cwd: path.dirname(this.exe), windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    proc.stdout?.on('data', () => {}); // drain: a full pipe would stall the server
    proc.stderr?.on('data', () => {});
    let exited = false;
    proc.on('exit', (code) => {
      exited = true;
      if (this.proc === proc) { this.proc = null; this.ready = null; }
      if (code) this.log(`whisper server exited ${code}`);
    });
    proc.on('error', (err) => { exited = true; this.log(`whisper server failed: ${err.message}`); if (this.proc === proc) { this.proc = null; this.ready = null; } });
    const base = `http://${HOST}:${port}`;
    const started = Date.now();
    while (Date.now() - started < this.readyTimeoutMs) {
      if (exited || this.dead) throw new Error('Whisper server exited during start');
      try { await this.fetchImpl(`${base}/`, { signal: AbortSignal.timeout(1000) }); this.log(`whisper server ready in ${Date.now() - started} ms`); return base; }
      catch { await wait(this.readyPollMs); }
    }
    throw new Error('Whisper server did not start in time');
  }

  /**
   * @param {Buffer} wav 16 kHz mono 16-bit WAV
   * @returns {Promise<{ok:true, text:string, engine:'whisper'} | {ok:false, error:string}>}
   */
  async transcribe(wav) {
    try {
      const base = await this.start();
      const form = new FormData();
      form.append('file', new Blob([wav], { type: 'audio/wav' }), 'audio.wav');
      form.append('response_format', 'text');
      form.append('temperature', '0');
      const res = await this.fetchImpl(`${base}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      const body = await res.text();
      if (!res.ok) return { ok: false, error: `Whisper server answered ${res.status}` };
      return { ok: true, text: cleanWhisperText(body), engine: 'whisper' };
    } catch (error) {
      return { ok: false, error: `Whisper server unavailable (${String(error.message).slice(0, 120)})` };
    }
  }

  stopProcess() {
    const proc = this.proc;
    this.proc = null;
    if (proc) { try { proc.kill(); } catch { /* already gone */ } }
  }

  kill() { this.dead = true; this.ready = null; this.stopProcess(); }
}

module.exports = { WhisperServer, serverArgs, cleanWhisperText, pickFreePort };
