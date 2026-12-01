'use strict';
// Talks to src/native/helper.ps1 over line-delimited JSON.
// Each HelperClient owns one PowerShell process. Requests are serialised by the helper,
// so a long-running request (speak/recognize) blocks only its own instance. kill() is the
// cancellation mechanism; the process is respawned lazily on the next request.

const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

const HELPER_SCRIPT = path.join(__dirname, '..', 'native', 'helper.ps1');
const MAX_LINE = 1024 * 1024;

class HelperClient {
  /**
   * @param {string} name
   * @param {{ timeoutMs?: number, log?: (m:string)=>void, script?: string, onEvent?: (msg:object)=>void }} opts
   *   script: another helper script in src/native; onEvent: streamed messages with an `event` field.
   */
  constructor(name, { timeoutMs = 30000, log = () => {}, script = HELPER_SCRIPT, onEvent = () => {} } = {}) {
    this.name = name;
    this.timeoutMs = timeoutMs;
    this.log = log;
    this.script = script;
    this.onEvent = onEvent;
    this.proc = null;
    this.ready = null;
    this.pending = new Map();
    this.nextId = 1;
  }

  start() {
    if (this.proc) return this.ready;
    const proc = spawn('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.script],
      { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = proc;
    let resolveReady;
    let rejectReady;
    this.ready = new Promise((res, rej) => { resolveReady = res; rejectReady = rej; });
    this.ready.catch(() => {});
    const readyTimer = setTimeout(() => { if (this.proc === proc) this.kill(); }, 12000);
    this.cancelReady = () => { clearTimeout(readyTimer); rejectReady(new Error('helper cancelled before ready')); };
    let lineBytes = 0;
    proc.stdout.on('data', (chunk) => {
      for (const byte of chunk) { lineBytes = byte === 10 ? 0 : lineBytes + 1; if (lineBytes > MAX_LINE) break; }
      if (lineBytes > MAX_LINE && this.proc === proc) this.kill();
    });

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      if (this.proc !== proc) return;
      if (line.length > MAX_LINE) return;
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return; // valid JSON, but not a message (null, 42, [])
      if (msg.event === 'ready') { clearTimeout(readyTimer); resolveReady(); this.onEvent(msg); return; }
      if (msg.event) { this.onEvent(msg); return; }
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      entry.resolve(msg);
    });
    proc.stderr.on('data', (d) => this.log(`[helper:${this.name}] ${String(d).slice(0, 500)}`));
    proc.on('exit', (code) => {
      clearTimeout(readyTimer);
      if (this.proc !== proc) return;
      this.proc = null;
      rejectReady(new Error(`helper ${this.name} exited (${code})`));
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.resolve({ ok: false, reason: 'helper-exited' });
      }
      this.pending.clear();
    });
    proc.on('error', () => { clearTimeout(readyTimer); rejectReady(new Error('helper unavailable')); if (this.proc === proc) this.kill(); });
    proc.stdin.on('error', () => { if (this.proc === proc) this.kill(); });
    return this.ready;
  }

  async request(cmd, args = {}, timeoutMs = this.timeoutMs) {
    const ready = this.start();
    const proc = this.proc;
    try { await ready; } catch { return { ok: false, reason: 'helper-unavailable' }; }
    if (!proc || this.proc !== proc) return { ok: false, reason: 'helper-replaced' };
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, reason: 'timeout', unknownOutcome: true });
        if (this.proc === proc) this.kill();
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      try { proc.stdin.write(JSON.stringify({ ...args, id, cmd }) + '\n'); }
      catch { this.kill(); }
    });
  }

  kill() {
    const proc = this.proc;
    this.proc = null;
    if (this.cancelReady) { this.cancelReady(); this.cancelReady = null; }
    if (proc) { try { proc.kill(); } catch { /* already gone */ } }
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, reason: 'cancelled' });
    }
    this.pending.clear();
  }

  /** Writes a raw command line (for streaming helpers that answer with events, not ids). */
  async send(obj) {
    const ready = this.start();
    const proc = this.proc;
    try { await ready; } catch { return false; }
    if (!proc || this.proc !== proc) return false;
    try { proc.stdin.write(`${JSON.stringify(obj)}\n`); return true; }
    catch { this.kill(); return false; }
  }
}

const NATIVE_DIR = path.join(__dirname, '..', 'native');
HelperClient.script = (file) => path.join(NATIVE_DIR, file);

module.exports = { HelperClient };
