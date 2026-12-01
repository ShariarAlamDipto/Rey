'use strict';
// Spawns a CLI without a shell, with a deadline, abort support and bounded output capture.

const { spawn } = require('node:child_process');

const MAX_CAPTURE = 8 * 1024 * 1024;

/**
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd: string, env: Record<string,string>, stdin?: string, timeoutMs: number, signal?: AbortSignal, onStdout?: (chunk:string)=>void }} opts
 * @returns {Promise<{ code: number|null, stdout: string, stderr: string, timedOut: boolean, aborted: boolean }>}
 */
function runProcess(command, args, { cwd, env, stdin, timeoutMs, signal, onStdout = null }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      resolve({ code: null, stdout: '', stderr: '', timedOut: false, aborted: true });
      return;
    }
    let child;
    try {
      child = spawn(command, args, { cwd, env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      reject(err);
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;
    let overflow = false;
    let settled = false;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    const finish = (code, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (error) reject(error); else resolve({ code, stdout, stderr, timedOut, aborted, overflow });
    };
    const terminate = () => {
      kill(); child.stdout.destroy(); child.stderr.destroy(); child.stdin.destroy();
      finish(null);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c) => { if (settled) return; stdoutBytes += Buffer.byteLength(c, 'utf8'); if (stdoutBytes > MAX_CAPTURE) { overflow = true; terminate(); } else { stdout += c; if (onStdout) { try { onStdout(c); } catch { /* progress must never break the call */ } } } });
    child.stderr.on('data', (c) => { if (settled) return; stderrBytes += Buffer.byteLength(c, 'utf8'); if (stderrBytes > MAX_CAPTURE) { overflow = true; terminate(); } else stderr += c; });

    const kill = () => { try { child.kill(); } catch { /* already gone */ } };
    const timer = setTimeout(() => { timedOut = true; terminate(); }, timeoutMs);
    const onAbort = () => { aborted = true; terminate(); };
    signal?.addEventListener('abort', onAbort, { once: true });

    child.on('error', (err) => {
      finish(null, err);
    });
    child.on('close', (code) => {
      finish(code);
    });
    child.stdin.on('error', () => { /* child exited before reading stdin */ });
    child.stdin.end(stdin ?? '');
  });
}

module.exports = { runProcess };
